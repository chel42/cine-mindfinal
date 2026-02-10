import Peer, { DataConnection } from 'peerjs';
import { Message, User } from '../types';

// P2P Event Types
export type P2PPayload = 
  | { type: 'CHAT_MESSAGE'; message: Message }
  | { type: 'USER_JOIN'; user: User }
  | { type: 'SYNC_VIDEO'; state: 'PLAY' | 'PAUSE' | 'SEEK'; timestamp: number }
  | { type: 'REQUEST_STATE' } // Guest asking for current history
  | { type: 'STATE_SYNC'; messages: Message[]; users: User[] } // Host sending history
  | { type: 'ANALYZE_REQUEST'; base64?: string; timestamp?: number; user?: User; videoUrl?: string }; // Guest asking host to analyze a frame or timestamp

export type P2PListener = (payload: P2PPayload) => void;

class P2PService {
  private peer: Peer | null = null;
  private connections: Map<string, DataConnection> = new Map();
  private listeners: P2PListener[] = [];
  private stateProvider?: () => { messages: any[]; users: any[] };

  private myId: string = '';
  private isHost: boolean = false;

  constructor() {}

  // Initialize as Host or Guest
  async init(id: string): Promise<string> {
    this.myId = id;
    
    return new Promise((resolve, reject) => {
        // Clean up old instance if exists
        if (this.peer) this.peer.destroy();

        // Create new Peer (Using default free PeerServer)
        this.peer = new Peer(id, {
            debug: 1,
            config: {
                iceServers: [
                    { urls: 'stun:stun.l.google.com:19302' },
                    { urls: 'stun:global.stun.twilio.com:3478' }
                ]
            }
        });

        this.peer.on('open', (id) => {
            console.log('[P2P] My Peer ID:', id);
            resolve(id);
        });

        this.peer.on('connection', (conn) => {
            this.handleConnection(conn);
            // If I'm host and stateProvider exists, send state to this new connection after open
            conn.on('open', () => {
                if (this.isHost && this.stateProvider) {
                    const state = this.stateProvider();
                    try {
                        conn.send({ type: 'STATE_SYNC', messages: state.messages, users: state.users });
                    } catch (e) {
                        console.error('[P2P] Failed sending STATE_SYNC to new peer', e);
                    }
                }
            });
        });

        this.peer.on('error', (err) => {
            console.error('[P2P] Error:', err);
            // If ID is taken, we might want to auto-recover or alert
        });
    });
  }

  // Connect to a Host
  connect(hostId: string) {
    if (!this.peer) return;
    console.log('[P2P] Connecting to host:', hostId);
    
    const conn = this.peer.connect(hostId, { reliable: true });
    this.handleConnection(conn);
  }

  // Handle incoming connection (both ways)
  private handleConnection(conn: DataConnection) {
    conn.on('open', () => {
        console.log('[P2P] Connection opened:', conn.peer);
        this.connections.set(conn.peer, conn);
        
        // If I am just joining (guest), ask for state
        if (!this.isHost) {
            this.send({ type: 'REQUEST_STATE' });
        }
    });

    conn.on('data', (data: any) => {
        // console.log('[P2P] Received:', data);
        this.notifyListeners(data as P2PPayload);
    });

    conn.on('close', () => {
        console.log('[P2P] Connection closed:', conn.peer);
        this.connections.delete(conn.peer);
    });
  }

  // Send data to everyone (if Host) or to Host (if Guest)
  broadcast(payload: P2PPayload) {
    // If I'm the host, send to all connected clients
    this.connections.forEach(conn => {
        if (conn.open) conn.send(payload);
    });
  }

  // Send to whoever I am connected to (same as broadcast for now)
  send(payload: P2PPayload) {
    this.connections.forEach(conn => {
        if (conn.open) conn.send(payload);
    });
  }

  // Send to a specific peerId
  sendTo(peerId: string, payload: P2PPayload) {
    const conn = this.connections.get(peerId);
    if (conn && conn.open) conn.send(payload);
  }

  // Host can provide a function to return the current state for late-joiners
  setStateProvider(provider: () => { messages: any[]; users: any[] }) {
    this.stateProvider = provider;
  }

  getState() {
    return this.stateProvider ? this.stateProvider() : { messages: [], users: [] };
  }

  subscribe(listener: P2PListener) {
    this.listeners.push(listener);
    return () => {
        this.listeners = this.listeners.filter(l => l !== listener);
    };
  }

  private notifyListeners(payload: P2PPayload) {
    this.listeners.forEach(l => l(payload));
  }

  setHostMode(isHost: boolean) {
      this.isHost = isHost;
  }
  
  disconnect() {
      if(this.peer) {
          this.peer.destroy();
          this.peer = null;
      }
      this.connections.clear();
  }
}

export const p2pService = new P2PService();