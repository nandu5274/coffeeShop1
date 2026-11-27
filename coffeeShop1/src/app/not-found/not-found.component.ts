import { CommonModule, Location } from '@angular/common';
import { Component, OnDestroy, OnInit } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { Router, RouterModule } from '@angular/router';

/** Fallback 404 page rendered lazily for unmatched routes and `/404`. */
@Component({
  selector: 'app-not-found',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './not-found.component.html',
  styleUrls: ['./not-found.component.scss']
})
export class NotFoundComponent implements OnInit, OnDestroy {
  requestedPath = '/';
  private previousTitle = '';

  constructor(
    private router: Router,
    private location: Location,
    private titleService: Title
  ) {}

  ngOnInit(): void {
    const rawUrl = this.router.url || window.location.pathname || '/';
    this.requestedPath = rawUrl.split('#')[0] || '/';
    this.previousTitle = this.titleService.getTitle();
    this.titleService.setTitle('404 - Page Not Found | Cafe Kubera');
  }

  ngOnDestroy(): void {
    if (this.previousTitle) {
      this.titleService.setTitle(this.previousTitle);
    }
  }

  /** Navigates back in history if available, otherwise returns to home. */
  goBack(): void {
    if (window.history.length > 1) {
      this.location.back();
    } else {
      this.router.navigate(['/']);
    }
  }
}
