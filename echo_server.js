import * as net from "net";
import * as readline from "readline"; // <-- NEW: Import readline

const server = net.createServer();
const HOST = '127.0.0.1';
const PORT = 1234;

server.on('connection', (socket) => {
    console.log(`✨ New connection from ${socket.remoteAddress}:${socket.remotePort}`);
    
    // --- NEW: Use readline to split the byte stream by newlines ---
    const rl = readline.createInterface({
        input: socket,
        output: socket,
        terminal: false // Important: prevents readline from adding extra formatting
    });

    // 'line' event fires ONLY when a complete message (ending in \n) is received
    rl.on('line', (message) => {
        console.log(`📩 Received complete message: "${message}"`);

        // Echo it back with a newline so the client sees it properly
        socket.write(`Echo: ${message}\n`);

        if (message.toLowerCase() === 'q') {
            console.log('Server closing connection due to "q" command.');
            socket.end(); 
        }
    });

    socket.on('end', () => {
        console.log('🔌 Client disconnected (EOF received).');
    });
});

server.listen(PORT, HOST, () => {
    console.log(`Server is listening on ${HOST}:${PORT}`);
});

server.on('error', (err) => {
    console.error('Server error:', err.message);
    process.exit(1);
});