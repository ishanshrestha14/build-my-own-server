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

// 1. Initialize the Listener wrapper
function listenerInit(server) {
    const listener = {
        server: server,
        err: null,
        acceptor: null, // Holds the resolve/reject functions for soAccept
    };

    // Listen for new connections
    server.on('connection', (socket) => {
        // Note: Because we use pauseOnConnect: true, the socket is already paused!
        
        if (listener.acceptor) {
            // We have a pending soAccept() promise waiting. 
            // Wrap the raw socket in our TCPConn and fulfill the promise!
            const conn = soInit(socket);
            listener.acceptor.resolve(conn);
            listener.acceptor = null;
        } else {
            // Edge case: A client connected, but our code isn't currently 
            // waiting in soAccept(). Just close it to prevent memory leaks.
            socket.destroy();
        }
    });

    // Listen for server errors (e.g., port already in use)
    server.on('error', (err) => {
        listener.err = err;
        if (listener.acceptor) {
            listener.acceptor.reject(err);
            listener.acceptor = null;
        }
    });

    return listener;
}

// 2. Promise-based Accept
function soAccept(listener) {
    return new Promise((resolve, reject) => {
        // If the server already crashed, reject immediately
        if (listener.err) {
            reject(listener.err);
            return;
        }
        // Otherwise, save the resolve/reject functions and wait for a connection
        listener.acceptor = { resolve, reject };
    });
}

// 3. Promise-based Listen
function soListen(host, port) {
    // Create the raw Node.js server
    const server = net.createServer({ pauseOnConnect: true });
    
    // Wrap it in our custom listener
    const listener = listenerInit(server);
    
    // Return a Promise that resolves ONLY when the server is successfully listening
    return new Promise((resolve, reject) => {
        server.listen(port, host, () => {
            resolve(listener); // Success! Hand back the listener wrapper
        });
        server.on('error', reject); // Fail! Reject the promise
    });
}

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
    console.assert(!conn.reader); // no concurrent calls
    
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
async function serveClient(conn) {
    // `conn` is the TCPConn wrapper produced by soInit()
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
    conn.socket.destroy();
}

// 4. The Main Async Loop
async function main() {
    console.log('Starting server...');
    
    // Wait for the server to bind to the port
    const listener = await soListen(HOST, PORT);
    console.log(`Server is listening on ${HOST}:${PORT}`);

    // Loop forever, waiting for clients
    while (true) {
        // Wait for a new connection!
        const conn = await soAccept(listener);
        console.log(`✨ New connection from ${conn.socket.remoteAddress}:${conn.socket.remotePort}`);
        
        // Start handling the client. 
        // Notice we DO NOT use 'await' here! 
        // We want to immediately loop back to soAccept() to catch the NEXT client.
        serveClient(conn).catch((err) => {
            console.error('❌ Exception in serveClient:', err);
        });
    }
}

// Start the application
main().catch((err) => {
    console.error('Fatal server error:', err);
    process.exit(1);
});