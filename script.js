class WalkieTalkie {
    constructor() {
        this.deviceId = this.generateDeviceId();
        this.socket = null;
        this.peerConnections = {};
        this.localStream = null;
        this.audioContext = null;
        this.analyser = null;
        this.isMuted = false;
        this.isTalking = false;
        this.currentFrequency = null;
        this.connectedPeers = new Set();
        
        this.initializeElements();
        this.initializeEventListeners();
        this.initializeSocket();
        this.updateDeviceId();
    }

    generateDeviceId() {
        return 'DEV-' + Math.random().toString(36).substr(2, 9).toUpperCase();
    }

    updateDeviceId() {
        document.getElementById('deviceId').textContent = this.deviceId;
    }

    initializeElements() {
        this.joinBtn = document.getElementById('joinBtn');
        this.leaveBtn = document.getElementById('leaveBtn');
        this.muteBtn = document.getElementById('muteBtn');
        this.talkBtn = document.getElementById('talkBtn');
        this.frequencyInput = document.getElementById('frequencyInput');
        this.volumeSlider = document.getElementById('volumeSlider');
        this.usersList = document.getElementById('usersList');
        this.status = document.getElementById('status');
        this.latency = document.getElementById('latency');
        this.canvas = document.getElementById('audioVisualizer');
        this.ctx = this.canvas.getContext('2d');
        this.inputLevel = document.getElementById('inputLevel');
        this.outputLevel = document.getElementById('outputLevel');
        this.activeSpeakers = document.getElementById('activeSpeakers');
    }

    initializeEventListeners() {
        this.joinBtn.addEventListener('click', () => this.joinFrequency());
        this.leaveBtn.addEventListener('click', () => this.leaveFrequency());
        this.muteBtn.addEventListener('click', () => this.toggleMute());
        this.talkBtn.addEventListener('mousedown', () => this.startTalking());
        this.talkBtn.addEventListener('mouseup', () => this.stopTalking());
        this.talkBtn.addEventListener('touchstart', (e) => {
            e.preventDefault();
            this.startTalking();
        });
        this.talkBtn.addEventListener('touchend', (e) => {
            e.preventDefault();
            this.stopTalking();
        });
        this.volumeSlider.addEventListener('input', (e) => this.setVolume(e.target.value));
        
        // Update canvas size on resize
        window.addEventListener('resize', () => this.resizeCanvas());
        this.resizeCanvas();
    }

    resizeCanvas() {
        this.canvas.width = this.canvas.offsetWidth;
        this.canvas.height = this.canvas.offsetHeight;
    }

    initializeSocket() {
        // Connect to signaling server
        this.socket = io('http://localhost:3000');
        
        this.socket.on('connect', () => {
            console.log('Connected to signaling server');
            this.updateStatus('Connected to server', false);
            
            // Send device info to server
            this.socket.emit('register', {
                deviceId: this.deviceId,
                type: 'walkie-talkie'
            });
        });

        this.socket.on('users-on-frequency', (users) => {
            this.updateUsersList(users);
        });

        this.socket.on('user-joined', (userData) => {
            this.addUserToList(userData);
            this.connectToPeer(userData);
        });

        this.socket.on('user-left', (deviceId) => {
            this.removeUserFromList(deviceId);
            this.disconnectPeer(deviceId);
        });

        this.socket.on('offer', async (data) => {
            await this.handleOffer(data);
        });

        this.socket.on('answer', async (data) => {
            await this.handleAnswer(data);
        });

        this.socket.on('ice-candidate', async (data) => {
            await this.handleIceCandidate(data);
        });

        this.socket.on('latency', (latency) => {
            this.latency.textContent = `Latency: ${latency}ms`;
        });
    }

    updateStatus(message, isConnected) {
        this.status.textContent = message;
        this.status.className = isConnected ? 'status connected' : 'status';
    }

    updateUsersList(users) {
        this.usersList.innerHTML = '';
        
        if (users.length === 0) {
            const li = document.createElement('li');
            li.textContent = 'No devices connected yet';
            li.className = 'empty';
            this.usersList.appendChild(li);
            return;
        }

        users.forEach(user => {
            this.addUserToList(user);
        });
    }

    addUserToList(user) {
        const existing = Array.from(this.usersList.children).find(
            li => li.dataset.deviceId === user.deviceId
        );
        
        if (!existing) {
            const li = document.createElement('li');
            li.textContent = `${user.deviceId} (${user.frequency} MHz)`;
            li.dataset.deviceId = user.deviceId;
            this.usersList.appendChild(li);
            this.connectedPeers.add(user.deviceId);
            this.updateActiveSpeakers();
        }
    }

    removeUserFromList(deviceId) {
        const li = this.usersList.querySelector(`[data-device-id="${deviceId}"]`);
        if (li) {
            li.remove();
            this.connectedPeers.delete(deviceId);
            this.updateActiveSpeakers();
        }
    }

    updateActiveSpeakers() {
        this.activeSpeakers.textContent = this.connectedPeers.size;
    }

    async joinFrequency() {
        const frequency = parseFloat(this.frequencyInput.value);
        
        if (isNaN(frequency) || frequency < 400 || frequency > 470) {
            alert('Please enter a valid frequency between 400-470 MHz');
            return;
        }

        this.currentFrequency = frequency;
        
        try {
            // Get microphone access
            this.localStream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    echoCancellation: false,
                    noiseSuppression: false,
                    autoGainControl: false
                }
            });
            
            // Initialize audio analysis
            this.initializeAudioAnalysis();
            
            // Join frequency on server
            this.socket.emit('join-frequency', {
                deviceId: this.deviceId,
                frequency: frequency
            });
            
            this.updateStatus(`Connected to ${frequency} MHz`, true);
            this.joinBtn.disabled = true;
            this.leaveBtn.disabled = false;
            this.talkBtn.disabled = false;
            this.frequencyInput.disabled = true;
            
        } catch (error) {
            console.error('Error accessing microphone:', error);
            alert('Could not access microphone. Please check permissions.');
        }
    }

    leaveFrequency() {
        this.socket.emit('leave-frequency', {
            deviceId: this.deviceId,
            frequency: this.currentFrequency
        });
        
        // Stop all tracks
        if (this.localStream) {
            this.localStream.getTracks().forEach(track => track.stop());
            this.localStream = null;
        }
        
        // Close all peer connections
        Object.values(this.peerConnections).forEach(pc => pc.close());
        this.peerConnections = {};
        this.connectedPeers.clear();
        
        this.updateStatus('Disconnected', false);
        this.joinBtn.disabled = false;
        this.leaveBtn.disabled = true;
        this.talkBtn.disabled = true;
        this.frequencyInput.disabled = false;
        this.updateUsersList([]);
        
        // Stop audio visualization
        if (this.animationId) {
            cancelAnimationFrame(this.animationId);
        }
    }

    initializeAudioAnalysis() {
        if (!this.audioContext) {
            this.audioContext = new (window.AudioContext || window.webkitAudioContext)();
        }
        
        // Create analyser for input
        this.analyser = this.audioContext.createAnalyser();
        this.analyser.fftSize = 256;
        const source = this.audioContext.createMediaStreamSource(this.localStream);
        source.connect(this.analyser);
        
        // Start visualization
        this.visualizeAudio();
    }

    visualizeAudio() {
        const bufferLength = this.analyser.frequencyBinCount;
        const dataArray = new Uint8Array(bufferLength);
        
        const draw = () => {
            this.animationId = requestAnimationFrame(draw);
            
            this.analyser.getByteFrequencyData(dataArray);
            
            // Calculate average volume for display
            const average = dataArray.reduce((a, b) => a + b) / bufferLength;
            this.inputLevel.textContent = `${Math.round((average / 255) * 100)}%`;
            
            // Draw visualization
            this.ctx.fillStyle = 'rgba(0, 0, 0, 0.1)';
            this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
            
            const barWidth = (this.canvas.width / bufferLength) * 2.5;
            let barHeight;
            let x = 0;
            
            for (let i = 0; i < bufferLength; i++) {
                barHeight = (dataArray[i] / 255) * this.canvas.height;
                
                // Create gradient
                const gradient = this.ctx.createLinearGradient(0, 0, 0, this.canvas.height);
                gradient.addColorStop(0, '#4cc9f0');
                gradient.addColorStop(0.5, '#4361ee');
                gradient.addColorStop(1, '#3a0ca3');
                
                this.ctx.fillStyle = gradient;
                this.ctx.fillRect(x, this.canvas.height - barHeight, barWidth, barHeight);
                
                x += barWidth + 1;
            }
        };
        
        draw();
    }

    async connectToPeer(userData) {
        if (this.peerConnections[userData.deviceId]) return;
        
        const peerConnection = new RTCPeerConnection({
            iceServers: [
                { urls: 'stun:stun.l.google.com:19302' },
                { urls: 'stun:stun1.l.google.com:19302' }
            ]
        });
        
        this.peerConnections[userData.deviceId] = peerConnection;
        
        // Add local stream
        if (this.localStream) {
            this.localStream.getTracks().forEach(track => {
                peerConnection.addTrack(track, this.localStream);
            });
        }
        
        // Handle incoming audio
        peerConnection.ontrack = (event) => {
            const audio = document.createElement('audio');
            audio.srcObject = event.streams[0];
            audio.autoplay = true;
            audio.volume = this.volumeSlider.value / 100;
            
            // Monitor output level
            this.monitorOutputLevel(event.streams[0]);
        };
        
        // Handle ICE candidates
        peerConnection.onicecandidate = (event) => {
            if (event.candidate) {
                this.socket.emit('ice-candidate', {
                    to: userData.deviceId,
                    candidate: event.candidate
                });
            }
        };
        
        // Create and send offer
        const offer = await peerConnection.createOffer();
        await peerConnection.setLocalDescription(offer);
        
        this.socket.emit('offer', {
            to: userData.deviceId,
            offer: offer
        });
    }

    async handleOffer(data) {
        const peerConnection = new RTCPeerConnection({
            iceServers: [
                { urls: 'stun:stun.l.google.com:19302' },
                { urls: 'stun:stun1.l.google.com:19302' }
            ]
        });
        
        this.peerConnections[data.from] = peerConnection;
        
        // Add local stream
        if (this.localStream) {
            this.localStream.getTracks().forEach(track => {
                peerConnection.addTrack(track, this.localStream);
            });
        }
        
        // Handle incoming audio
        peerConnection.ontrack = (event) => {
            const audio = document.createElement('audio');
            audio.srcObject = event.streams[0];
            audio.autoplay = true;
            audio.volume = this.volumeSlider.value / 100;
            
            // Monitor output level
            this.monitorOutputLevel(event.streams[0]);
        };
        
        // Handle ICE candidates
        peerConnection.onicecandidate = (event) => {
            if (event.candidate) {
                this.socket.emit('ice-candidate', {
                    to: data.from,
                    candidate: event.candidate
                });
            }
        };
        
        // Set remote description and create answer
        await peerConnection.setRemoteDescription(data.offer);
        const answer = await peerConnection.createAnswer();
        await peerConnection.setLocalDescription(answer);
        
        this.socket.emit('answer', {
            to: data.from,
            answer: answer
        });
    }

    async handleAnswer(data) {
        const peerConnection = this.peerConnections[data.from];
        if (peerConnection) {
            await peerConnection.setRemoteDescription(data.answer);
        }
    }

    async handleIceCandidate(data) {
        const peerConnection = this.peerConnections[data.from];
        if (peerConnection) {
            await peerConnection.addIceCandidate(data.candidate);
        }
    }

    disconnectPeer(deviceId) {
        if (this.peerConnections[deviceId]) {
            this.peerConnections[deviceId].close();
            delete this.peerConnections[deviceId];
        }
    }

    toggleMute() {
        this.isMuted = !this.isMuted;
        
        if (this.localStream) {
            this.localStream.getAudioTracks().forEach(track => {
                track.enabled = !this.isMuted;
            });
        }
        
        this.muteBtn.innerHTML = this.isMuted ? 
            '<i class="fas fa-microphone-slash"></i> Unmute' : 
            '<i class="fas fa-microphone"></i> Mute';
            
        this.muteBtn.classList.toggle('muted', this.isMuted);
    }

    startTalking() {
        this.isTalking = true;
        this.talkBtn.classList.add('talking');
        this.talkBtn.innerHTML = '<i class="fas fa-bullhorn"></i> Talking...';
        
        // In a real walkie-talkie, this would enable transmission
        console.log('Transmission started');
    }

    stopTalking() {
        this.isTalking = false;
        this.talkBtn.classList.remove('talking');
        this.talkBtn.innerHTML = '<i class="fas fa-bullhorn"></i> Hold to Talk';
        
        console.log('Transmission stopped');
    }

    setVolume(volume) {
        const volumePercent = parseInt(volume);
        
        // Adjust volume for all audio elements
        document.querySelectorAll('audio').forEach(audio => {
            audio.volume = volumePercent / 100;
        });
        
        // Update output level display
        this.outputLevel.textContent = `${volumePercent}%`;
    }

    monitorOutputLevel(stream) {
        // This would analyze output audio level
        // Simplified for this example
        setInterval(() => {
            if (!this.isMuted && this.isTalking) {
                const randomLevel = Math.floor(Math.random() * 100);
                this.outputLevel.textContent = `${randomLevel}%`;
            }
        }, 500);
    }
}

// Initialize the app when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
    const app = new WalkieTalkie();
    window.walkieTalkie = app; // Make accessible for debugging
});