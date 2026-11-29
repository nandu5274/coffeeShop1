import { CommonModule } from '@angular/common';
import { Component, OnInit } from '@angular/core';
import { Router } from '@angular/router';
import {
  OWNER_PRIMARY_BOXES,
  OWNER_SECONDARY_BOXES,
  OwnerPortalBox,
  setPwaAppRole
} from '../common/pwa-mode.utils';

@Component({
  selector: 'app-owner-portal',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './owner-portal.component.html',
  styleUrls: ['./owner-portal.component.scss']
})
export class OwnerPortalComponent implements OnInit {
  readonly primaryBoxes = OWNER_PRIMARY_BOXES;
  readonly secondaryBoxes = OWNER_SECONDARY_BOXES;

  constructor(private router: Router) {}

  ngOnInit(): void {
    setPwaAppRole('owner');
  }

  openPortal(box: OwnerPortalBox): void {
    void this.router.navigate([box.path], {
      queryParams: box.queryParams
    });
  }

  switchToRolePrompt(): void {
    setPwaAppRole(null);
    void this.router.navigate(['/']);
  }

  openCustomerStorefront(): void {
    setPwaAppRole('customer');
    void this.router.navigate(['/']);
  }
}
