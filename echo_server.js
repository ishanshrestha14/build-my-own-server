import * as net from "net";

// 1. Define our custom wrapper type (using JSDoc for clarity in JS)
/**
 * @typedef {Object} TCPConn
 * @property {net.Socket} socket - The underlying Node.js socket
 * @property {Error|null} err - Stores any socket error
 * @property {boolean} ended - True if the client sent EOF
 * @property {Object|null} reader - Holds the resolve/reject functions of the current read Promise
 */

const HOST = '127.0.0.1';
const PORT = 1234;

// 2. Initialize the wrapper and set up event listeners
function soInit(socket) {
    /** @type {TCPConn} */
    const conn = {
        socket: socket,
        err: null,
        ended: false,
        reader: null,
    };

    // Handle incoming data
    socket.on('data', (data) => {
        if (conn.reader) {
            // Pause the stream so we don't get overwhelmed (Backpressure!)
            conn.socket.pause();
            // Fulfill the pending Promise with the data
            conn.reader.resolve(data);
            conn.reader = null;
        }
    });

    // Handle client disconnect (EOF)
    socket.on('end', () => {
        conn.ended = true;
        if (conn.reader) {
            // Fulfill the Promise with an empty Buffer to signal EOF
            conn.reader.resolve(Buffer.from(''));
            conn.reader = null;
        }
    });

    // Handle errors
    socket.on('error', (err) => {
        conn.err = err;
        if (conn.reader) {
            conn.reader.reject(err);
            conn.reader = null;
        }
    });

    return conn;
}

// 3. Promise-based Read
function soRead(conn) {
    return new Promise((resolve, reject) => {
        // If we already know the state, resolve/reject immediately
        if (conn.err) {
            reject(conn.err);
            return;
        }
        if (conn.ended) {
            resolve(Buffer.from('')); // Return empty buffer for EOF
            return;
        }

        // Otherwise, save the resolve/reject functions and resume the stream
        conn.reader = { resolve, reject };
        conn.socket.resume(); // This allows the 'data' event to fire again
    });
}

// 4. Promise-based Write
function soWrite(conn, data) {
    return new Promise((resolve, reject) => {
        if (conn.err) {
            reject(conn.err);
            return;
        }

        // Node's socket.write accepts a callback for when the OS accepts the data
        conn.socket.write(data, (err) => {
            if (err) {
                reject(err);
            } else {
                resolve();
            }
        });
    });
}

// 5. The Async Connection Handler
async function serveClient(socket) {
    const conn = soInit(socket);
    
    // A simple, clean, top-to-bottom loop!
    while (true) {
        const data = await soRead(conn);
        
        // If data length is 0, the client sent EOF
        if (data.length === 0) {
            console.log('🔌 End connection (EOF)');
            break;
        }

        console.log(`📩 Received: "${data.toString().trim()}"`);
        
        // Echo it back, AND WAIT for the OS to accept it (Backpressure)
        await soWrite(conn, data);

        if (data.toString().includes('q')) {
            console.log('Server closing connection due to "q".');
            break;
        }
    }
    
    // Clean up
    socket.destroy();
}

// 6. Create Server (Note: pauseOnConnect is vital for our backpressure logic!)
const server = net.createServer({ pauseOnConnect: true });

server.on('connection', (socket) => {
    console.log(`✨ New connection from ${socket.remoteAddress}:${socket.remotePort}`);
    // Start the async task. We DO NOT await it here, allowing concurrent connections!
    serveClient(socket).catch((err) => {
        console.error('❌ Exception in serveClient:', err);
    });
});

server.listen(PORT, HOST, () => {
    console.log(`Server is listening on ${HOST}:${PORT}`);
});

server.on('error', (err) => {
    console.error('Server error:', err.message);
    process.exit(1);
});