// Simple multiplayer server for Escape Rooms 3D
// Run: npm install && npm start
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname, 'public')));

server.listen(PORT, () => {
  console.log(`Escape Rooms server running on http://localhost:${PORT}`);
});

// --- Game state --- //
/**
 * State per roomId:
 * {
 *   players: { [socketId]: {name, x,y,z, rx,ry,rz, alive} },
 *   doorOpen: boolean,
 *   key: { x,y,z, takenBy: null|socketId },
 *   foodPickups: [{id,x,y,z,taken:false}, ...],
 *   waterPickups: [{id,x,y,z,taken:false}, ...]
 * }
 */
const rooms = {};

function rand(min, max) { return Math.random() * (max - min) + min; }
function randInt(min, max) { return Math.floor(rand(min, max)); }

function createRoom(roomId) {
  const size = 24; // room half-size (meters)
  const makePickups = (type, count) =>
    Array.from({length: count}).map((_,i) => ({
      id: `${type}-${Date.now()}-${i}-${Math.random().toString(36).slice(2,7)}`,
      x: rand(-size+2, size-2),
      y: 1,
      z: rand(-size+2, size-2),
      taken: false
    }));
  rooms[roomId] = {
    players: {},
    doorOpen: false,
    doorPos: { x: size, y: 1.5, z: 0 },
    key: { x: rand(-size+2, size-2), y: 1, z: rand(-size+2, size-2), takenBy: null },
    foodPickups: makePickups('food', randInt(2,5)),
    waterPickups: makePickups('water', randInt(2,5)),
    size
  };
}

io.on('connection', (socket) => {
  const roomId = 'lobby'; // single shared room (can be extended to multiple)
  if (!rooms[roomId]) createRoom(roomId);
  const state = rooms[roomId];

  socket.join(roomId);

  // Initialize new player
  state.players[socket.id] = {
    name: `P${Object.keys(state.players).length}`,
    x: rand(-5,5),
    y: 1.6,
    z: rand(-5,5),
    rx: 0, ry: 0, rz: 0,
    alive: true
  };

  // Welcome with full state
  socket.emit('state:init', {
    id: socket.id,
    you: state.players[socket.id],
    players: state.players,
    doorOpen: state.doorOpen,
    doorPos: state.doorPos,
    key: state.key,
    foodPickups: state.foodPickups,
    waterPickups: state.waterPickups,
    size: state.size
  });

  // Inform others
  socket.to(roomId).emit('player:join', { id: socket.id, player: state.players[socket.id] });

  // Movement updates
  socket.on('player:move', (data) => {
    const p = state.players[socket.id];
    if (!p) return;
    p.x = data.x; p.y = data.y; p.z = data.z;
    p.rx = data.rx; p.ry = data.ry; p.rz = data.rz;
    socket.to(roomId).emit('player:move', { id: socket.id, p });
  });

  // Pickup key
  socket.on('pickup:key', () => {
    if (state.doorOpen) return;
    if (state.key.takenBy && state.key.takenBy !== socket.id) return;
    state.key.takenBy = socket.id;
    io.to(roomId).emit('pickup:key', { takenBy: socket.id });
  });

  // Use key to open door
  socket.on('door:open', () => {
    if (state.doorOpen) return;
    if (state.key.takenBy === socket.id) {
      state.doorOpen = true;
      io.to(roomId).emit('door:open', {});
      // After a short delay, new random room (reset state, keep players)
      setTimeout(() => {
        const playersOld = state.players;
        createRoom(roomId);
        // re-add existing players in new room
        rooms[roomId].players = playersOld;
        io.to(roomId).emit('room:new', {
          doorPos: rooms[roomId].doorPos,
          key: rooms[roomId].key,
          foodPickups: rooms[roomId].foodPickups,
          waterPickups: rooms[roomId].waterPickups,
          size: rooms[roomId].size
        });
      }, 2000);
    }
  });

  // Food/water pickup consume
  socket.on('pickup:consume', ({type, id}) => {
    const list = type === 'food' ? state.foodPickups : state.waterPickups;
    const item = list.find(p => p.id === id && !p.taken);
    if (item) {
      item.taken = true;
      io.to(roomId).emit('pickup:consume', { type, id });
    }
  });

  socket.on('disconnect', () => {
    delete state.players[socket.id];
    socket.to(roomId).emit('player:leave', { id: socket.id });
  });
});
