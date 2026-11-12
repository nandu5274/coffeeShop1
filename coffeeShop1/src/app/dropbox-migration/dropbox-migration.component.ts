import { Component, OnInit } from '@angular/core';
import { DropboxMigrationService, MigrationOrderItem } from '../service/dropbox-migration.service';

@Component({
  selector: 'app-dropbox-migration',
  templateUrl: './dropbox-migration.component.html',
  styleUrls: ['./dropbox-migration.component.scss']
})
export class DropboxMigrationComponent implements OnInit {
  isCheckingDb: boolean = false;
  dbStatus: { online: boolean; message: string } | null = null;

  isScanning: boolean = false;
  isMigrating: boolean = false;
  scanProgressText: string = '';

  archiveFilesAfterSync: boolean = true;
  orders: MigrationOrderItem[] = [];
  
  scanScope: 'all' | 'paid' | 'approved' = 'all';
  typeFilter: 'all' | 'paid' | 'approved' = 'all';
  filterStatus: 'all' | 'pending' | 'migrated' | 'error' = 'all';

  migrationCurrentIndex: number = 0;
  migrationTotalCount: number = 0;
  migrationPercentage: number = 0;

  logs: Array<{ time: string; text: string; type: 'info' | 'success' | 'warn' | 'error' }> = [];

  constructor(private migrationService: DropboxMigrationService) {}

  ngOnInit(): void {
    this.checkDatabase();
  }

  addLog(text: string, type: 'info' | 'success' | 'warn' | 'error' = 'info'): void {
    const time = new Date().toLocaleTimeString('en-US', { hour12: false });
    this.logs.unshift({ time, text, type });
    if (this.logs.length > 200) {
      this.logs.pop();
    }
  }

  async checkDatabase(): Promise<void> {
    this.isCheckingDb = true;
    this.addLog('Checking Hasura Database connection status...', 'info');
    try {
      this.dbStatus = await this.migrationService.checkDatabaseHealth();
      if (this.dbStatus.online) {
        this.addLog('Database is ONLINE! Ready to dump orders.', 'success');
      } else {
        this.addLog(`Database is OFFLINE: ${this.dbStatus.message}`, 'error');
      }
    } catch (e: any) {
      this.dbStatus = { online: false, message: e?.message || 'Connection failed' };
      this.addLog('Failed to check database health.', 'error');
    } finally {
      this.isCheckingDb = false;
    }
  }

  async scanDropbox(scope: 'all' | 'paid' | 'approved' = this.scanScope): Promise<void> {
    this.scanScope = scope;
    this.isScanning = true;
    this.orders = [];
    this.addLog(`Starting scan of Dropbox (${scope.toUpperCase()} orders)...`, 'info');

    try {
      let scanned: MigrationOrderItem[] = [];
      const onProgress = (msg: string) => { this.scanProgressText = msg; };

      if (scope === 'paid') {
        scanned = await this.migrationService.scanDropboxPaidOrders(onProgress);
      } else if (scope === 'approved') {
        scanned = await this.migrationService.scanDropboxApprovedOrders(onProgress);
      } else {
        scanned = await this.migrationService.scanAllDropboxOrders(onProgress);
      }

      this.orders = scanned;
      const paidFound = scanned.filter(o => o.category === 'paid').length;
      const approvedFound = scanned.filter(o => o.category === 'approved').length;
      this.addLog(`Found ${scanned.length} orders in Dropbox (${paidFound} Paid, ${approvedFound} Approved).`, 'success');

      // Check which orders already exist in the database
      if (this.dbStatus?.online && scanned.length > 0) {
        this.addLog('Checking for existing orders in Database to prevent duplicates...', 'info');
        for (const item of this.orders) {
          const refId = item.order?.order_ref_id;
          if (refId) {
            const check = await this.migrationService.checkOrderExistsInDb(refId);
            if (check.exists) {
              item.status = 'already_in_db';
              item.dbOrderId = check.dbId;
            }
          }
        }
        this.addLog('Duplicate check complete.', 'info');
      }
    } catch (err: any) {
      this.addLog(`Scan failed: ${err?.message || err}`, 'error');
    } finally {
      this.isScanning = false;
      this.scanProgressText = '';
    }
  }

  get filteredOrders(): MigrationOrderItem[] {
    let result = this.orders;

    if (this.typeFilter !== 'all') {
      result = result.filter(o => o.category === this.typeFilter);
    }

    if (this.filterStatus === 'pending') {
      result = result.filter(o => o.status === 'pending');
    } else if (this.filterStatus === 'migrated') {
      result = result.filter(o => o.status === 'migrated' || o.status === 'already_in_db');
    } else if (this.filterStatus === 'error') {
      result = result.filter(o => o.status === 'error');
    }

    return result;
  }

  get totalOrdersCount(): number {
    return this.orders.length;
  }

  get paidCount(): number {
    return this.orders.filter(o => o.category === 'paid').length;
  }

  get approvedCount(): number {
    return this.orders.filter(o => o.category === 'approved').length;
  }

  get pendingCount(): number {
    return this.orders.filter(o => o.status === 'pending').length;
  }

  get migratedCount(): number {
    return this.orders.filter(o => o.status === 'migrated' || o.status === 'already_in_db').length;
  }

  get totalRevenue(): number {
    return this.orders.reduce((acc, curr) => {
      const val = parseFloat(curr.paidDetails?.paid_amount) || parseFloat(curr.order?.order_total_amount) || 0;
      return acc + val;
    }, 0);
  }

  async migrateSingle(item: MigrationOrderItem): Promise<void> {
    if (!this.dbStatus?.online) {
      await this.checkDatabase();
      if (!this.dbStatus?.online) {
        alert('Cannot migrate: Database is still offline. Please verify Hasura is running first.');
        return;
      }
    }

    this.addLog(`Migrating ${item.category.toUpperCase()} order ${item.fileName} ...`, 'info');
    const result = await this.migrationService.migrateSingleOrder(item, this.archiveFilesAfterSync);

    if (result.success) {
      this.addLog(`Successfully dumped ${item.fileName} (DB Order ID: #${result.dbOrderId}, Status: ${item.category === 'paid' ? 'paid' : 'Approved'})`, 'success');
    } else {
      this.addLog(`Error migrating ${item.fileName}: ${result.message}`, 'error');
    }
  }

  async migrateAll(): Promise<void> {
    if (!this.dbStatus?.online) {
      await this.checkDatabase();
      if (!this.dbStatus?.online) {
        alert('Cannot migrate: Database is currently offline. Please wait until Hasura is online.');
        return;
      }
    }

    const pendingOrders = this.orders.filter((o) => o.status === 'pending');
    if (pendingOrders.length === 0) {
      alert('No pending orders to migrate!');
      return;
    }

    const paidPending = pendingOrders.filter(o => o.category === 'paid').length;
    const approvedPending = pendingOrders.filter(o => o.category === 'approved').length;

    if (!confirm(`Are you sure you want to migrate ${pendingOrders.length} orders (${paidPending} Paid, ${approvedPending} Approved) from Dropbox into Hasura database?`)) {
      return;
    }

    this.isMigrating = true;
    this.migrationTotalCount = pendingOrders.length;
    this.migrationCurrentIndex = 0;
    this.migrationPercentage = 0;

    this.addLog(`Starting batch migration of ${pendingOrders.length} orders (${paidPending} Paid, ${approvedPending} Approved)...`, 'info');

    let successCount = 0;
    let failCount = 0;

    for (let i = 0; i < pendingOrders.length; i++) {
      const order = pendingOrders[i];
      this.migrationCurrentIndex = i + 1;
      this.migrationPercentage = Math.round(((i + 1) / pendingOrders.length) * 100);

      this.addLog(`[${i + 1}/${pendingOrders.length}] Processing ${order.category.toUpperCase()} ${order.fileName}...`, 'info');
      const res = await this.migrationService.migrateSingleOrder(order, this.archiveFilesAfterSync);

      if (res.success) {
        successCount++;
        this.addLog(`[${i + 1}/${pendingOrders.length}] Done! Order ID #${res.dbOrderId} (${order.category === 'paid' ? 'paid' : 'Approved'})`, 'success');
      } else {
        failCount++;
        this.addLog(`[${i + 1}/${pendingOrders.length}] FAILED: ${res.message}`, 'error');
      }

      await new Promise((r) => setTimeout(r, 200));
    }

    this.isMigrating = false;
    this.addLog(
      `Batch migration finished: ${successCount} successful, ${failCount} failed.`,
      failCount === 0 ? 'success' : 'warn'
    );
  }

  clearLogs(): void {
    this.logs = [];
  }
}
