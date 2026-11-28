import { Injectable, OnDestroy } from '@angular/core';
import { Observable, Subject } from 'rxjs';
import SockJS from 'sockjs-client';
import { KUBERA_API_WEB_SOCKET_URL } from '../common/constanst';

@Injectable({
  providedIn: 'root'
})
export class WebSocketService implements OnDestroy {
  private messageSubject: Subject<MessageEvent> = new Subject<MessageEvent>();
  private connectionStatusSubject: Subject<boolean> = new Subject<boolean>();
  private isOpen: boolean = false;
  private socket: any = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private listenersBound: boolean = false;
  private destroyed: boolean = false;
  private pendingMessages: string[] = [];
  private readonly MAX_PENDING_MESSAGES = 20;

  private readonly handleOffline = () => {
    this.closeConnection();
    this.updateConnectionStatus(false);
  };

  private readonly handleOnline = () => {
    this.reconnect();
  };

  constructor() {}

  /** Connects lazily when an active staff/order feature actually needs real-time WS. */
  public ensureConnected(): void {
    if (this.destroyed || this.socket) {
      return;
    }
    this.setupConnectionListeners();
    this.connect();
  }

  private connect(): void {
    if (this.destroyed) {
      return;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    try {
      this.socket = new SockJS(KUBERA_API_WEB_SOCKET_URL);
    } catch (e) {
      console.error('SockJS init failed', e);
      this.socket = null;
      return;
    }

    this.socket.onopen = () => {
      this.isOpen = true;
      this.updateConnectionStatus(true);
      this.flushPendingMessages();
    };

    this.socket.onclose = () => {
      this.isOpen = false;
      this.socket = null;
      this.updateConnectionStatus(false);
      this.reconnect();
    };

    this.socket.onerror = (error: any) => {
      console.error('WebSocket error', error);
      this.isOpen = false;
      this.updateConnectionStatus(false);
      try {
        this.socket?.close();
      } catch {}
    };

    this.socket.onmessage = (event: MessageEvent) => this.handleMessage(event);
  }

  private setupConnectionListeners(): void {
    if (this.listenersBound) {
      return;
    }
    this.listenersBound = true;
    window.addEventListener('offline', this.handleOffline);
    window.addEventListener('online', this.handleOnline);
  }

  private handleMessage(event: MessageEvent): void {
    this.messageSubject.next(event);
  }

  sendMessage(message: string): void {
    const msgStr = String(message ?? '');
    if (this.isOpen && this.socket) {
      this.socket.send(msgStr);
      return;
    }
    if (this.pendingMessages.length >= this.MAX_PENDING_MESSAGES) {
      this.pendingMessages.shift();
    }
    this.pendingMessages.push(msgStr);
    this.ensureConnected();
  }

  private flushPendingMessages(): void {
    if (!this.isOpen || !this.socket || this.pendingMessages.length === 0) {
      return;
    }
    const queue = this.pendingMessages.splice(0, this.pendingMessages.length);
    for (const msg of queue) {
      try {
        this.socket.send(msg);
      } catch (e) {
        console.warn('Failed to flush pending WebSocket message:', e);
      }
    }
  }

  send(message: any): void {
    this.sendMessage(message);
  }

  closeConnection(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      try {
        this.socket.onclose = null;
        this.socket.close();
      } catch {}
      this.socket = null;
    }
    this.isOpen = false;
    this.updateConnectionStatus(false);
  }

  onMessage(callback: (data: any) => void): void {
    this.ensureConnected();
    if (this.socket) {
      this.socket.onmessage = (event: any) => {
        callback(JSON.parse(event.data));
      };
    }
  }

  getMessageSubject(): Observable<MessageEvent> {
    this.ensureConnected();
    return this.messageSubject.asObservable();
  }

  getConnectionStatus(): Observable<boolean> {
    this.ensureConnected();
    return this.connectionStatusSubject.asObservable();
  }

  private updateConnectionStatus(isConnected: boolean): void {
    this.connectionStatusSubject.next(isConnected);
  }

  reconnect(): void {
    if (this.destroyed) {
      return;
    }
    this.closeConnection();
    if (!navigator.onLine) {
      return;
    }
    this.setupConnectionListeners();
    this.reconnectTimer = setTimeout(() => this.connect(), 1500);
  }

  isConnectionEstablished(): boolean {
    return this.isOpen;
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.pendingMessages = [];
    if (this.listenersBound) {
      window.removeEventListener('offline', this.handleOffline);
      window.removeEventListener('online', this.handleOnline);
      this.listenersBound = false;
    }
    this.closeConnection();
  }
}
