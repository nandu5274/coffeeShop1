import { Component, OnDestroy, OnInit } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import {
  CupScoreTally,
  CupSide,
  GameId,
  GamesScoreService,
  WaitingOrderBanner
} from './games-score.service';
import { OnlineDuelService } from './online-duel.service';

export interface ArcadeGameCard {
  id: GameId;
  emoji: string;
  title: string;
  subtitle: string;
  tag: string;
  accentClass: string;
}

@Component({
  selector: 'app-games',
  templateUrl: './games.component.html',
  styleUrls: ['./games.component.scss']
})
export class GamesComponent implements OnInit, OnDestroy {
  // Always start on the Games List screen first; launch game once clicked
  activeGame: GameId | null = null;
  isActivelyPlaying = false;
  bestScores: Record<string, number> = {};
  cupScores: CupScoreTally = { red: 0, blue: 0 };
  waitingBanner: WaitingOrderBanner | null = null;

  // Player Name Gate
  playerName = '';
  player2Name = '';
  nameInput = '';
  nameError = '';
  showNameModal = false;
  private pendingGameId: GameId | null = null;
  pendingRoomCode: string | null = null;

  // 1-Hour Play Session Limit & Zero-Load Cleanup
  sessionExpired = false;
  remainingTimeLabel = '60:00';
  isLowTime = false;
  redirectSeconds = 6;
  private sessionTimer: ReturnType<typeof setInterval> | null = null;
  private redirectTimer: ReturnType<typeof setInterval> | null = null;
  private readonly onVisibilityChange = (): void => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      this.tickSessionTimer();
    }
  };

  lobbyJoinCode = '';
  lobbyJoinError = '';
  lobbyJoining = false;

  readonly gamesCatalog: ArcadeGameCard[] = [
    {
      id: 'air-hockey',
      emoji: '🏒',
      title: 'Air Hockey',
      subtitle: 'Slide paddles & smash the neon puck into rival goal',
      tag: 'Drag',
      accentClass: 'orb-hockey'
    },
    {
      id: 'ping-pong',
      emoji: '🏓',
      title: 'Ping Pong',
      subtitle: 'Fast vertical rally duel with accelerating spin shots',
      tag: 'Swipe',
      accentClass: 'orb-pong'
    },
    {
      id: 'sumo',
      emoji: '🥋',
      title: 'Sumo Ring',
      subtitle: 'Push & dash your opponent completely out of the ring',
      tag: 'Push',
      accentClass: 'orb-sumo'
    },
    {
      id: 'spinner-war',
      emoji: '🌀',
      title: 'Spinner War',
      subtitle: 'Turbo tops collide — knock rival off the shrinking stage',
      tag: 'Spin',
      accentClass: 'orb-spinner'
    },
    {
      id: 'tic-tac-toe',
      emoji: '⭕',
      title: 'Tic Tac Toe',
      subtitle: 'Classic Red O vs Blue X neon 3×3 tournament battle',
      tag: 'Board',
      accentClass: 'orb-ttt'
    },
    {
      id: 'tug-of-war',
      emoji: '🪢',
      title: 'Pull the Rope',
      subtitle: 'Frantic finger tap battle to yank the rope across the line',
      tag: 'Tap',
      accentClass: 'orb-tug'
    },
    {
      id: 'snakes',
      emoji: '🐍',
      title: 'Neon Snakes',
      subtitle: 'Steer glowing trails, eat orbs & trap your opponent',
      tag: 'Turn',
      accentClass: 'orb-snakes'
    },
    {
      id: 'penalty',
      emoji: '⚽',
      title: 'Penalty Kicks',
      subtitle: 'Alternate Striker & Keeper to outsmart your rival',
      tag: 'Shoot',
      accentClass: 'orb-penalty'
    }
  ];

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    public scoreService: GamesScoreService,
    private onlineService: OnlineDuelService
  ) { }

  ngOnInit(): void {
    const qp = this.route.snapshot.queryParamMap;
    this.waitingBanner = this.scoreService.resolveWaitingBanner(
      qp.get('order'),
      qp.get('from'),
      qp.get('trackId')
    );

    const remainingMs = this.scoreService.getRemainingSessionMs(true);
    if (this.scoreService.isSessionLocked() || remainingMs <= 0) {
      this.handleSessionExpired();
      return;
    }

    this.updateSessionDisplay(remainingMs);
    this.sessionTimer = setInterval(() => this.tickSessionTimer(), 1000);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    }

    this.refreshAllStats();

    const roomParam = qp.get('room');
    const gameParam = qp.get('game') as GameId | null;
    const savedName = this.scoreService.getPlayerName();
    this.playerName = savedName;
    this.nameInput = this.scoreService.getSuggestedPlayerName();

    if (roomParam) {
      this.lobbyJoinCode = roomParam;
    }

    // Ask for player's name before entering the games or joining an invited online room
    if (!savedName) {
      this.pendingRoomCode = roomParam;
      this.pendingGameId =
        gameParam && this.gamesCatalog.some(g => g.id === gameParam) ? gameParam : null;
      this.showNameModal = true;
      return;
    }

    this.onlineService.myName = savedName;
    if (roomParam) {
      void this.joinRoomFromLobby(roomParam, gameParam || undefined);
    } else if (gameParam && this.gamesCatalog.some(g => g.id === gameParam)) {
      this.activeGame = gameParam;
    }
  }

  ngOnDestroy(): void {
    this.stopSessionTimers();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
    this.onlineService.hardReset(true);
  }

  private tickSessionTimer(): void {
    if (this.sessionExpired) return;
    const remainingMs = this.scoreService.getRemainingSessionMs(false);
    if (this.scoreService.isSessionLocked() || remainingMs <= 0) {
      this.handleSessionExpired();
      return;
    }
    this.updateSessionDisplay(remainingMs);
  }

  private updateSessionDisplay(remainingMs: number): void {
    this.remainingTimeLabel = this.scoreService.formatRemainingTime(remainingMs);
    this.isLowTime = remainingMs <= 5 * 60 * 1000;
  }

  private handleSessionExpired(): void {
    if (this.sessionExpired) return;
    this.stopSessionTimers();
    this.sessionExpired = true;
    this.activeGame = null;
    this.isActivelyPlaying = false;
    this.showNameModal = false;
    this.pendingGameId = null;
    this.pendingRoomCode = null;
    this.lobbyJoinCode = '';
    this.lobbyJoinError = '';
    this.lobbyJoining = false;
    this.playerName = '';
    this.player2Name = '';
    this.nameInput = '';
    this.nameError = '';
    this.bestScores = {};
    this.cupScores = { red: 0, blue: 0 };
    this.remainingTimeLabel = '00:00';
    this.isLowTime = true;

    this.onlineService.hardReset(true);
    this.scoreService.expireAndClearSession();

    this.redirectSeconds = 6;
    this.redirectTimer = setInterval(() => {
      this.redirectSeconds -= 1;
      if (this.redirectSeconds <= 0) {
        this.goToKuberaHome();
      }
    }, 1000);
  }

  private stopSessionTimers(): void {
    if (this.sessionTimer !== null) {
      clearInterval(this.sessionTimer);
      this.sessionTimer = null;
    }
    if (this.redirectTimer !== null) {
      clearInterval(this.redirectTimer);
      this.redirectTimer = null;
    }
  }

  goToKuberaHome(): void {
    this.stopSessionTimers();
    this.onlineService.hardReset(true);
    void this.router.navigate(['/']);
  }

  openNamePrompt(): void {
    if (this.sessionExpired || this.scoreService.isSessionLocked()) {
      this.handleSessionExpired();
      return;
    }
    this.nameInput = this.playerName || this.scoreService.getSuggestedPlayerName();
    this.nameError = '';
    this.showNameModal = true;
    this.scoreService.playSound('tap');
  }

  confirmPlayerName(): void {
    if (this.sessionExpired || this.scoreService.isSessionLocked()) {
      this.handleSessionExpired();
      return;
    }
    const clean = this.scoreService.sanitizePlayerName(this.nameInput);
    if (clean.length < 2) {
      this.nameError = 'Please enter at least 2 characters for your name.';
      return;
    }

    this.playerName = this.scoreService.setPlayerName(clean);
    this.onlineService.myName = this.playerName;
    this.nameError = '';
    this.showNameModal = false;
    this.scoreService.playSound('ding');

    const roomToJoin = this.pendingRoomCode;
    const gameToOpen = this.pendingGameId;
    this.pendingRoomCode = null;
    this.pendingGameId = null;

    if (roomToJoin) {
      void this.joinRoomFromLobby(roomToJoin, gameToOpen || undefined);
    } else if (gameToOpen) {
      this.selectGame(gameToOpen);
    }
  }

  async joinRoomFromLobby(rawCode?: string, expectedGame?: GameId): Promise<void> {
    if (this.sessionExpired || this.scoreService.isSessionLocked()) {
      this.handleSessionExpired();
      return;
    }
    const code = String(rawCode ?? this.lobbyJoinCode).replace(/\D+/g, '');
    if (code.length < 4 || this.lobbyJoining) {
      return;
    }
    if (!this.playerName) {
      this.pendingRoomCode = code;
      this.pendingGameId = expectedGame || null;
      this.showNameModal = true;
      return;
    }

    this.lobbyJoining = true;
    this.lobbyJoinError = '';
    const joinedGame = await this.onlineService.joinRoom(code, expectedGame, this.playerName);
    this.lobbyJoining = false;
    if (joinedGame && this.gamesCatalog.some(g => g.id === joinedGame)) {
      this.selectGame(joinedGame);
    } else if (expectedGame && this.gamesCatalog.some(g => g.id === expectedGame)) {
      this.lobbyJoinError = this.onlineService.statusText || 'Room expired or not found.';
      this.activeGame = expectedGame;
    } else {
      this.lobbyJoinError = this.onlineService.statusText || 'Room expired or not found.';
    }
  }

  selectGame(game: GameId | null): void {
    if (this.sessionExpired || this.scoreService.isSessionLocked()) {
      this.handleSessionExpired();
      return;
    }
    if (game && !this.playerName) {
      this.pendingGameId = game;
      this.openNamePrompt();
      return;
    }
    this.activeGame = game;
    this.isActivelyPlaying = false;
    this.refreshAllStats();
    if (game) {
      this.scoreService.playSound('tap');
    }
  }

  nextGame(currentId: GameId): void {
    const idx = this.gamesCatalog.findIndex(item => item.id === currentId);
    const nextIdx = idx >= 0 ? (idx + 1) % this.gamesCatalog.length : 0;
    this.selectGame(this.gamesCatalog[nextIdx].id);
  }

  onPlayingStateChange(playing: boolean): void {
    this.isActivelyPlaying = playing;
    this.player2Name = this.scoreService.getPlayer2Name();
  }

  onCupWin(event: { winner: CupSide | 'draw'; gameId: GameId }): void {
    if (event.winner === 'red' || event.winner === 'blue') {
      this.cupScores = this.scoreService.recordCupWin(event.winner, event.gameId);
    } else {
      this.scoreService.incrementMatchesPlayed(event.gameId);
    }
    this.refreshAllStats();
  }

  resetCupScores(): void {
    this.cupScores = this.scoreService.resetCupScores();
    this.scoreService.playSound('tap');
  }

  refreshAllStats(): void {
    const scores: Record<string, number> = {};
    for (const item of this.gamesCatalog) {
      scores[item.id] = this.scoreService.getBestScore(item.id);
    }
    this.bestScores = scores;
    this.cupScores = this.scoreService.getCupScores();
    const latestName = this.scoreService.getPlayerName();
    if (latestName) {
      this.playerName = latestName;
    }
    this.player2Name = this.scoreService.getPlayer2Name();
  }

  toggleMute(): void {
    this.scoreService.toggleMute();
  }

  goBack(): void {
    if (this.sessionExpired) {
      this.goToKuberaHome();
      return;
    }
    if (this.activeGame !== null) {
      this.selectGame(null);
      return;
    }
    if (this.waitingBanner) {
      this.router.navigate([this.waitingBanner.backRoute]);
    } else {
      this.router.navigate(['/']);
    }
  }
}
