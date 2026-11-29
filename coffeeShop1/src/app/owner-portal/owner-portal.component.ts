import { CommonModule } from '@angular/common';
import { Component, HostListener, OnDestroy, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import {
  EMPLOYEE_PORTAL_BOXES,
  OWNER_PRIMARY_BOXES,
  OWNER_SECONDARY_BOXES,
  OwnerPortalBox,
  clearOwnerPwaSession,
  formatPwaCountdown,
  getOwnerPwaSessionRemainingSec,
  getPwaAppRole,
  isOwnerPwaSessionValid,
  isPwaAppMode,
  setPwaAppRole,
  startOwnerPwaSession,
  verifyOwnerPwaPassword
} from '../common/pwa-mode.utils';

@Component({
  selector: 'app-owner-portal',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './owner-portal.component.html',
  styleUrls: ['./owner-portal.component.scss']
})
export class OwnerPortalComponent implements OnInit, OnDestroy {
  portalMode: 'owner' | 'employee' | 'locked' = 'locked';
  primaryBoxes: OwnerPortalBox[] = [];
  secondaryBoxes: OwnerPortalBox[] = [];
  ownerRemainingSec = 0;
  passwordInput = '';
  passwordError = '';
  showPasswordText = false;
  expiredNotice = '';
  copiedPath: string | null = null;
  private sessionTimer?: number;
  private copyResetTimer?: number;

  constructor(private router: Router) {}

  ngOnInit(): void {
    this.syncPortalState();
  }

  private syncPortalState(): void {
    const role = getPwaAppRole();
    if (role === 'employee') {
      this.portalMode = 'employee';
      this.primaryBoxes = EMPLOYEE_PORTAL_BOXES;
      this.secondaryBoxes = [];
      this.stopSessionTimer();
      return;
    }

    if (role === 'owner' && isOwnerPwaSessionValid()) {
      this.activateOwnerView();
      return;
    }

    if (role === 'owner') {
      clearOwnerPwaSession();
      this.expiredNotice = 'Owner session ended after 1 hour. Please log in again.';
    }

    this.stopSessionTimer();
    this.portalMode = 'locked';
    this.primaryBoxes = [];
    this.secondaryBoxes = [];

    if (isPwaAppMode()) {
      setPwaAppRole(null);
      void this.router.navigate(['/'], { replaceUrl: true });
    }
  }

  private activateOwnerView(): void {
    this.portalMode = 'owner';
    this.primaryBoxes = OWNER_PRIMARY_BOXES;
    this.secondaryBoxes = OWNER_SECONDARY_BOXES;
    this.passwordError = '';
    this.expiredNotice = '';
    this.startSessionTimer();
  }

  private startSessionTimer(): void {
    this.stopSessionTimer();
    this.ownerRemainingSec = getOwnerPwaSessionRemainingSec();
    if (this.ownerRemainingSec <= 0) {
      this.handleSessionExpired();
      return;
    }
    this.sessionTimer = window.setInterval(() => {
      if (this.portalMode !== 'owner') {
        this.stopSessionTimer();
        return;
      }
      const rem = getOwnerPwaSessionRemainingSec();
      this.ownerRemainingSec = rem;
      if (rem <= 0) {
        this.handleSessionExpired();
      }
    }, 1000);
  }

  private stopSessionTimer(): void {
    if (this.sessionTimer !== undefined) {
      window.clearInterval(this.sessionTimer);
      this.sessionTimer = undefined;
    }
    this.ownerRemainingSec = 0;
  }

  private handleSessionExpired(): void {
    clearOwnerPwaSession();
    setPwaAppRole(null);
    this.stopSessionTimer();
    this.portalMode = 'locked';
    this.primaryBoxes = [];
    this.secondaryBoxes = [];
    this.passwordInput = '';
    this.expiredNotice = 'Owner session ended after 1 hour. Signed out automatically.';
    if (isPwaAppMode()) {
      void this.router.navigate(['/'], { replaceUrl: true });
    }
  }

  submitUnlock(): void {
    if (!verifyOwnerPwaPassword(this.passwordInput)) {
      this.passwordError = 'Incorrect password. Please try again.';
      return;
    }
    startOwnerPwaSession();
    this.passwordInput = '';
    this.passwordError = '';
    this.showPasswordText = false;
    this.activateOwnerView();
  }

  get ownerCountdownText(): string {
    return formatPwaCountdown(this.ownerRemainingSec);
  }

  openPortal(box: OwnerPortalBox): void {
    if (this.portalMode === 'owner' && !isOwnerPwaSessionValid()) {
      this.handleSessionExpired();
      return;
    }
    void this.router.navigate([box.path], {
      queryParams: box.queryParams
    });
  }

  copyPortalLink(box: OwnerPortalBox, event: Event): void {
    event.stopPropagation();
    const qs = box.queryParams && Object.keys(box.queryParams).length
      ? `?${new URLSearchParams(box.queryParams).toString()}`
      : '';
    const fullUrl = `${window.location.origin}${box.path}${qs}`;
    this.writeClipboard(fullUrl).then(() => {
      this.copiedPath = box.path;
      if (this.copyResetTimer !== undefined) {
        window.clearTimeout(this.copyResetTimer);
      }
      this.copyResetTimer = window.setTimeout(() => {
        if (this.copiedPath === box.path) {
          this.copiedPath = null;
        }
      }, 2200);
    });
  }

  private writeClipboard(text: string): Promise<void> {
    if (navigator.clipboard?.writeText) {
      return navigator.clipboard.writeText(text).catch(() => this.fallbackCopyText(text));
    }
    return this.fallbackCopyText(text);
  }

  private fallbackCopyText(text: string): Promise<void> {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    } catch {
      // Ignore copy fallback failure on locked-down webviews
    }
    return Promise.resolve();
  }

  switchToRolePrompt(): void {
    clearOwnerPwaSession();
    setPwaAppRole(null);
    this.stopSessionTimer();
    void this.router.navigate(['/'], { replaceUrl: true });
  }

  openCustomerStorefront(): void {
    clearOwnerPwaSession();
    setPwaAppRole('customer');
    this.stopSessionTimer();
    void this.router.navigate(['/'], { replaceUrl: true });
  }

  @HostListener('window:focus')
  @HostListener('document:visibilitychange')
  onResume(): void {
    if (document.visibilityState === 'hidden') {
      return;
    }
    if (this.portalMode === 'owner' && !isOwnerPwaSessionValid()) {
      this.handleSessionExpired();
    }
  }

  ngOnDestroy(): void {
    this.stopSessionTimer();
    if (this.copyResetTimer !== undefined) {
      window.clearTimeout(this.copyResetTimer);
      this.copyResetTimer = undefined;
    }
  }
}
