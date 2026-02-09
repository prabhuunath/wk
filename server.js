const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.static('.'));

const server = http.createServer(app);
const io = socketIo(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    }
});

// Store active users by frequency
const frequencies = new Map();

io.on('connection', (socket) => {
    console.log('New client connected:', socket.id);

    socket.on('register', (data) => {
        socket.deviceId = data.deviceId;
        console.log(`Device registered: ${data.deviceId}`);
    });

    socket.on('join-frequency', (data) => {
        const { deviceId, frequency } = data;
        
        // Add user to frequency
        if (!frequencies.has(frequency)) {
            frequencies.set(frequency, new Map());
        }
        
        const frequencyUsers = frequencies.get(frequency);
        frequencyUsers.set(deviceId, {
            socketId: socket.id,
            deviceId,
            frequency,
            joinedAt: new Date()
        });
        
        socket.frequency = frequency;
        
        // Notify user of existing users
        const users = Array.from(frequencyUsers.values());
        socket.emit('users-on-frequency', users);
        
        // Notify other users
        socket.to(getSocketIdsOnFrequency(frequency, socket.id)).emit('user-joined', {
            deviceId,
            frequency
        });
        
        console.log(`Device ${deviceId} joined frequency ${frequency}`);
        console.log(`Users on ${frequency} MHz:`, users.map(u => u.deviceId));
    });

    socket.on('leave-frequency', (data) => {
        const { deviceId, frequency } = data;
        
        if (frequencies.has(frequency)) {
            const frequencyUsers = frequencies.get(frequency);
            
            if (frequencyUsers.has(deviceId)) {
                frequencyUsers.delete(deviceId);
                
                // Remove frequency if empty
                if (frequencyUsers.size === 0) {
                    frequencies.delete(frequency);
                }
                
                // Notify other users
                socket.to(getSocketIdsOnFrequency(frequency, socket.id)).emit('user-left', deviceId);
                
                console.log(`Device ${deviceId} left frequency ${frequency}`);
            }
        }
        
        socket.frequency = null;
    });

    socket.on('offer', (data) => {
        const { to, offer } = data;
        const targetSocket = findSocketByDeviceId(to);
        
        if (targetSocket) {
            io.to(targetSocket.id).emit('offer', {
                from: socket.deviceId,
                offer
            });
        }
    });

    socket.on('answer', (data) => {
        const { to, answer } = data;
        const targetSocket = findSocketByDeviceId(to);
        
        if (targetSocket) {
            io.to(targetSocket.id).emit('answer', {
                from: socket.deviceId,
                answer
            });
        }
    });

    socket.on('ice-candidate', (data) => {
        const { to, candidate } = data;
        const targetSocket = findSocketByDeviceId(to);
        
        if (targetSocket) {
            io.to(targetSocket.id).emit('ice-candidate', {
                from: socket.deviceId,
                candidate
            });
        }
    });

    socket.on('disconnect', () => {
        console.log('Client disconnected:', socket.id);
        
        // Remove user from frequency
        if (socket.frequency && frequencies.has(socket.frequency)) {
            const frequencyUsers = frequencies.get(socket.frequency);
            
            // Find and remove by socket ID
            for (const [deviceId, user] of frequencyUsers.entries()) {
                if (user.socketId === socket.id) {
                    frequencyUsers.delete(deviceId);
                    
                    // Notify other users
                    socket.to(getSocketIdsOnFrequency(socket.frequency, socket.id)).emit('user-left', deviceId);
                    
                    console.log(`Device ${deviceId} disconnected from frequency ${socket.frequency}`);
                    break;
                }
            }
            
            // Remove frequency if empty
            if (frequencyUsers.size === 0) {
                frequencies.delete(socket.frequency);
            }
        }
    });

    // Latency measurement
    socket.on('ping', () => {
        socket.emit('pong', Date.now());
    });
});

function getSocketIdsOnFrequency(frequency, excludeSocketId) {
    const socketIds = [];
    
    if (frequencies.has(frequency)) {
        const frequencyUsers = frequencies.get(frequency);
        
        for (const user of frequencyUsers.values()) {
            const userSocket = io.sockets.sockets.get(user.socketId);
            if (userSocket && userSocket.id !== excludeSocketId) {
                socketIds.push(userSocket.id);
            }
        }
    }
    
    return socketIds;
}

function findSocketByDeviceId(deviceId) {
    for (const socket of io.sockets.sockets.values()) {
        if (socket.deviceId === deviceId) {
            return socket;
        }
    }
    return null;
}

// Periodically send latency updates
setInterval(() => {
    io.emit('latency', Math.floor(Math.random() * 50) + 10);
}, 5000);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`Signaling server running on port ${PORT}`);
});