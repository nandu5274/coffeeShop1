import { Component, OnInit } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { DropboxMigrationService, MigrationOrderItem } from '../service/dropbox-migration.service';
import { DataService } from '../service/data.service';
import { HasuraApiService } from '../service/hasura.api.service';
import { SharedService } from '../service/shared-service';
import { GraphqlService } from '../service/graphql.service';

export interface QStashSyncItem {
  orderId: string;
  orderRefId?: number | string;
  tableNo: string;
  tablePlace: string;
  itemSummary: string;
  itemCount: number;
  paidAmount: number;
  actualAmount: number;
  paymentMode: string;
  time: string;
  status: 'already_synced' | 'missing' | 'synced' | 'failed';
  selected: boolean;
  originalItem: any;
  errorMessage?: string;
}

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

  /* ================= SMART QSTASH SYNC MODAL ================= */
  isSyncModalOpen: boolean = false;
  isCheckingOtherDbs: boolean = false;
  isPushingToQStash: boolean = false;
  syncOrderItems: QStashSyncItem[] = [];
  syncProgressPercentage: number = 0;
  syncStatusMessage: string = '';
  syncFilterTab: 'missing' | 'all' | 'already_synced' = 'missing';
  syncSearchQuery: string = '';
  syncSuccessCount: number = 0;
  syncFailCount: number = 0;
  syncSelectedDate: string = '';
  syncDisplayDate: string = '';

  constructor(
    private migrationService: DropboxMigrationService,
    private dataService: DataService,
    private hasuraApiService: HasuraApiService,
    private sharedService: SharedService,
    private graphqlService: GraphqlService
  ) {}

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

  async openSyncOtherDatabasesModal(): Promise<void> {
    this.isSyncModalOpen = true;
    if (!this.syncSelectedDate) {
      const todayMMDDYYYY = this.sharedService.updateCurrentDateInIST(); // MM-DD-YYYY, e.g. "11-12-2026"
      const parts = todayMMDDYYYY.split('-');
      this.syncSelectedDate = `${parts[2]}-${parts[0]}-${parts[1]}`; // "2026-11-12"
    }
    await this.loadSyncOrders();
  }

  async onSyncDateChange(): Promise<void> {
    await this.loadSyncOrders();
  }

  async loadSyncOrders(): Promise<void> {
    this.isCheckingOtherDbs = true;
    this.syncOrderItems = [];
    this.syncProgressPercentage = 0;
    this.syncSuccessCount = 0;
    this.syncFailCount = 0;
    this.syncSearchQuery = '';

    // Calculate dates
    const dateParts = this.syncSelectedDate.split('-'); // [YYYY, MM, DD]
    const yyyy = dateParts[0];
    const mm = dateParts[1];
    const dd = dateParts[2];
    const dateMMDDYYYY = `${mm}-${dd}-${yyyy}`;
    const dateDDMMYYYY = `${dd}-${mm}-${yyyy}`;
    const dateGte = `${yyyy}-${mm}-${dd}T00:00:00+05:30`;
    this.syncDisplayDate = `${dd}-${mm}-${yyyy}`;

    this.syncStatusMessage = `Loading paid orders for ${this.syncDisplayDate} from Main Database...`;
    this.addLog(`Sync modal: Inspecting shift ${this.syncDisplayDate} ...`, 'info');

    try {
      // 1. Fetch in parallel:
      // a) Paid orders and payments from Main DB
      // b) Existing orders and payments from Dashboard DB (alive-bedbug-11)
      const [mainDbRes, aliveOrdersRes, alivePaymentsRes] = await Promise.all([
        firstValueFrom(
          this.graphqlService.getShiftPaidOrdersAndPayments(
            [dateMMDDYYYY, dateDDMMYYYY],
            dateGte
          )
        ).catch((err: any) => {
          console.warn('Main DB query error:', err);
          return null;
        }),
        firstValueFrom(
          this.hasuraApiService.getTodayOrdersFromAlive(this.syncSelectedDate, dateMMDDYYYY)
        ).catch((err: any) => {
          console.warn('alive-bedbug-11 orders query error:', err);
          return null;
        }),
        firstValueFrom(
          this.hasuraApiService.getTodayPaymentDetailsFromAlive(this.syncSelectedDate, dateMMDDYYYY)
        ).catch((err: any) => {
          console.warn('alive-bedbug-11 payments query error:', err);
          return null;
        })
      ]);

      // 2. Build Set of IDs that already exist in alive-bedbug-11 (Dashboard DB)
      const existingIdsSet = new Set<string>();
      const aliveOrders = aliveOrdersRes?.data?.order || [];
      const alivePayments = alivePaymentsRes?.data?.payment_details || [];

      aliveOrders.forEach((o: any) => {
        if (o.id !== null && o.id !== undefined) existingIdsSet.add(String(o.id).trim());
        if (o.order_ref_id !== null && o.order_ref_id !== undefined) existingIdsSet.add(String(o.order_ref_id).trim());
      });

      alivePayments.forEach((p: any) => {
        if (p.order_id) {
          String(p.order_id).split(',').forEach((id: string) => {
            const clean = id.trim();
            if (clean) existingIdsSet.add(clean);
          });
        }
        if (p.bill_no) existingIdsSet.add(String(p.bill_no).trim());
      });

      // 3. Process orders from Main DB
      const mainOrders = mainDbRes?.data?.kubera_order || [];
      const mainPayments = mainDbRes?.data?.kubera_payment_details || [];

      // Map payments by order_id and bill_no
      const paymentByOrderIdMap = new Map<string, any>();
      mainPayments.forEach((p: any) => {
        if (p.order_id) {
          String(p.order_id).split(',').forEach((id: string) => {
            const clean = id.trim();
            if (clean) paymentByOrderIdMap.set(clean, p);
          });
        }
        if (p.bill_no) {
          paymentByOrderIdMap.set(String(p.bill_no).trim(), p);
        }
      });

      const processedOrderIds = new Set<string>();
      const syncItems: QStashSyncItem[] = [];

      // Convert Main DB orders
      for (const o of mainOrders) {
        const orderIdStr = String(o.id);
        processedOrderIds.add(orderIdStr);

        // Find associated payment
        const pay = paymentByOrderIdMap.get(orderIdStr) || 
                    (o.order_ref_id ? paymentByOrderIdMap.get(String(o.order_ref_id)) : null) || {};

        const orderRefId = o.order_ref_id ? String(o.order_ref_id) : '';
        const billNo = pay.bill_no ? String(pay.bill_no) : orderIdStr;

        const idsToCheck: string[] = [orderIdStr];
        if (orderRefId) idsToCheck.push(orderRefId);
        if (billNo) idsToCheck.push(billNo);

        const alreadyInOtherDb = idsToCheck.some(id => existingIdsSet.has(id));

        const paidAmount = parseFloat(pay.paid_amount) || parseFloat(o.order_total_amount) || 0;
        const actualAmount = parseFloat(pay.actual_amount) || parseFloat(o.order_total_amount) || paidAmount;
        const paymentMode = pay.payment_mode || 'cash';
        const time = pay.created_time || o.created_at || '';
        const tableNo = o.table_no !== undefined && o.table_no !== null ? String(o.table_no) : '1';
        const tablePlace = o.table_place || 'DINE_IN';

        const items = o.order_items || [];
        const itemSummary = items.length > 0 
          ? items.map((i: any) => `${i.item_name} (x${i.item_quantity || 1})`).join(', ')
          : 'No items detail';

        syncItems.push({
          orderId: orderIdStr,
          orderRefId: orderRefId,
          tableNo: tableNo,
          tablePlace: tablePlace,
          itemSummary: itemSummary,
          itemCount: items.length,
          paidAmount: paidAmount,
          actualAmount: actualAmount,
          paymentMode: paymentMode,
          time: time,
          status: alreadyInOtherDb ? 'already_synced' : 'missing',
          selected: !alreadyInOtherDb,
          originalItem: {
            order: o,
            orderItems: items,
            paidDetails: pay,
            dbOrderId: o.id
          }
        });
      }

      // Also merge any offline Dropbox orders that were parsed into this.orders
      const targetDropboxOrders = this.orders.filter(o => o.category === 'paid');
      for (const item of targetDropboxOrders) {
        const orderData = item.order || {};
        const paid = item.paidDetails || {};
        const orderRefId = orderData.order_ref_id ? String(orderData.order_ref_id) : '';
        const dbId = item.dbOrderId ? String(item.dbOrderId) : (orderData.id ? String(orderData.id) : '');

        if (dbId && processedOrderIds.has(dbId)) {
          continue; // Already included from Main DB
        }

        const billNo = paid.bill_no ? String(paid.bill_no) : (orderData.billNo || '');
        const idsToCheck: string[] = [];
        if (dbId) idsToCheck.push(dbId);
        if (orderRefId) idsToCheck.push(orderRefId);
        if (billNo) idsToCheck.push(billNo);

        const alreadyInOtherDb = idsToCheck.some(id => id && existingIdsSet.has(id));
        const paidAmount = parseFloat(paid.paid_amount) || parseFloat(orderData.order_total_amount) || 0;
        const actualAmount = parseFloat(paid.actual_amount) || parseFloat(orderData.order_total_amount) || paidAmount;
        const mode = paid.mode || 'cash';
        const time = paid.period || orderData.created_at || '';
        const tableNo = orderData.table_no !== undefined ? String(orderData.table_no) : '1';
        const tablePlace = orderData.table_place || 'DINE_IN';

        const items = item.orderItems || [];
        const itemSummary = items.map((i: any) => `${i.item_name} (x${i.item_quantity || 1})`).join(', ');

        syncItems.push({
          orderId: dbId || (orderRefId ? `Ref-${orderRefId}` : item.fileName),
          orderRefId: orderRefId,
          tableNo: tableNo,
          tablePlace: tablePlace,
          itemSummary: itemSummary,
          itemCount: items.length,
          paidAmount: paidAmount,
          actualAmount: actualAmount,
          paymentMode: mode,
          time: time,
          status: alreadyInOtherDb ? 'already_synced' : 'missing',
          selected: !alreadyInOtherDb,
          originalItem: item
        });
      }

      // Sort: Missing orders first, then by Order ID desc
      syncItems.sort((a, b) => {
        if (a.status === 'missing' && b.status !== 'missing') return -1;
        if (a.status !== 'missing' && b.status === 'missing') return 1;
        const idA = parseInt(a.orderId, 10) || 0;
        const idB = parseInt(b.orderId, 10) || 0;
        return idB - idA;
      });

      this.syncOrderItems = syncItems;

      const missingCount = this.syncOrderItems.filter(i => i.status === 'missing').length;
      const syncedCount = this.syncOrderItems.filter(i => i.status === 'already_synced').length;
      this.syncFilterTab = missingCount > 0 ? 'missing' : 'all';

      if (syncItems.length === 0) {
        this.syncStatusMessage = `No paid orders found for ${this.syncDisplayDate}. Check date or scan Dropbox.`;
      } else if (missingCount > 0) {
        this.syncStatusMessage = `Found ${missingCount} order(s) missing in Dashboard DB. Ready to push to QStash!`;
      } else {
        this.syncStatusMessage = `All ${syncedCount} order(s) are already synced in Dashboard & Stocks DBs.`;
      }

      this.addLog(
        `Sync inspection for ${this.syncDisplayDate}: ${syncedCount} already in DB, ${missingCount} missing & ready to push.`,
        missingCount > 0 ? 'warn' : 'success'
      );
    } catch (err: any) {
      console.error('Error loading sync orders:', err);
      this.addLog(`Failed to load sync orders: ${err?.message || err}`, 'error');
      this.syncStatusMessage = `Error checking databases: ${err?.message || err}`;
    } finally {
      this.isCheckingOtherDbs = false;
    }
  }

  closeSyncDatabasesModal(): void {
    if (this.isPushingToQStash) return;
    this.isSyncModalOpen = false;
  }

  toggleSelectAllSyncOrders(onlyMissing: boolean = true): void {
    if (onlyMissing) {
      this.syncOrderItems.forEach(i => {
        if (i.status === 'missing') i.selected = true;
        else if (i.status === 'already_synced') i.selected = false;
      });
    } else {
      const allSelected = this.syncOrderItems.every(i => i.selected);
      this.syncOrderItems.forEach(i => i.selected = !allSelected);
    }
  }

  get selectedSyncOrdersCount(): number {
    return this.syncOrderItems.filter(i => i.selected).length;
  }

  get missingSyncOrdersCount(): number {
    return this.syncOrderItems.filter(i => i.status === 'missing').length;
  }

  get alreadySyncedOrdersCount(): number {
    return this.syncOrderItems.filter(i => i.status === 'already_synced').length;
  }

  get filteredSyncOrderItems(): QStashSyncItem[] {
    let list = this.syncOrderItems;

    if (this.syncFilterTab === 'missing') {
      list = list.filter(i => i.status === 'missing' || i.status === 'failed');
    } else if (this.syncFilterTab === 'already_synced') {
      list = list.filter(i => i.status === 'already_synced' || i.status === 'synced');
    }

    if (this.syncSearchQuery && this.syncSearchQuery.trim()) {
      const q = this.syncSearchQuery.toLowerCase().trim();
      list = list.filter(i =>
        i.orderId.toLowerCase().includes(q) ||
        (i.orderRefId && String(i.orderRefId).toLowerCase().includes(q)) ||
        (i.tableNo && i.tableNo.toLowerCase().includes(q)) ||
        (i.paymentMode && i.paymentMode.toLowerCase().includes(q)) ||
        (i.itemSummary && i.itemSummary.toLowerCase().includes(q))
      );
    }

    return list;
  }

  private buildQStashPayload(item: QStashSyncItem): any {
    try {
      const orig = item.originalItem || {};
      const order = Array.isArray(orig.order) ? orig.order[0] : (orig.order || {});
      const paid = Array.isArray(orig.paidDetails) ? orig.paidDetails[0] : (orig.paidDetails || {});
      const items = orig.order_items || orig.orderItems || order.order_items || [];

      const orderRefIdNum = order.order_ref_id ? Number(order.order_ref_id) : Math.floor(Date.now() / 1000);
      const parsedId = parseInt(item.orderId, 10);
      const orderIdNum = !isNaN(parsedId) 
        ? parsedId 
        : (orig.dbOrderId ? Number(orig.dbOrderId) : (order.id && !isNaN(Number(order.id)) ? Number(order.id) : orderRefIdNum));

      const parseTableNo = (val: any): number => {
        if (val === null || val === undefined || val === '') return 1;
        const num = Number(val);
        return isNaN(num) ? 1 : num;
      };

      const orderData = [
        {
          id: orderIdNum,
          order_ref_id: orderRefIdNum,
          table_no: parseTableNo(order.table_no),
          table_place: order.table_place || 'DINE_IN',
          customer_number: order.customer_number || '',
          employee: order.employee || 'DROPBOX_MIGRATION',
          order_status: 'paid',
          check_out_id: order.check_out_id ? String(order.check_out_id) : '',
          comments: order.comments || '',
          created_at: order.created_at || new Date().toISOString(),
          updated_at: order.updated_at || order.created_at || new Date().toISOString()
        }
      ];

      const itemData = items.map((i: any) => ({
        order_ref_id: orderRefIdNum,
        order_id: orderIdNum,
        item_name: i.item_name || 'Item',
        item_description: i.item_description || '',
        item_quantity: parseInt(i.item_quantity, 10) || 1,
        status: i.status || 'paid',
        created_at: i.created_at || order.created_at || new Date().toISOString(),
        updated_at: i.updated_at || order.created_at || new Date().toISOString()
      }));

      const modeMapped = item.paymentMode.toLowerCase() === 'online' ? 'Card' : (item.paymentMode.toLowerCase() === 'cash' ? 'Cash' : item.paymentMode);
      const billNo = paid.bill_no ? String(paid.bill_no) : (order.billNo ? String(order.billNo) : String(orderIdNum));
      const createdTime = paid.created_time || paid.period || this.sharedService.updateCurrentDateTimeInIST();
      const createdAt = paid.created_at || this.sharedService.updateCurrentDateInIST();

      const paymentData = [
        {
          order_id: String(orderIdNum),
          bill_no: billNo,
          payment_mode: modeMapped,
          actual_amount: item.actualAmount,
          paid_amount: item.paidAmount,
          created_at: createdAt,
          created_time: createdTime
        }
      ];

      return {
        orderData,
        itemData,
        paymentData
      };
    } catch (e) {
      console.error('Error preparing QStash payload:', e);
      return null;
    }
  }

  async executePushToQStash(): Promise<void> {
    const selectedItems = this.syncOrderItems.filter(item => item.selected && item.status !== 'synced');
    if (selectedItems.length === 0) return;

    this.isPushingToQStash = true;
    this.syncProgressPercentage = 0;
    this.syncSuccessCount = 0;
    this.syncFailCount = 0;

    const total = selectedItems.length;
    this.addLog(`Starting QStash sync of ${total} order(s) to Dashboard DB & Stocks DB...`, 'info');

    for (let i = 0; i < total; i++) {
      const item = selectedItems[i];
      this.syncStatusMessage = `[${i + 1}/${total}] Pushing Order #${item.orderId} to Upstash QStash...`;

      try {
        const payload = this.buildQStashPayload(item);
        if (!payload) {
          throw new Error('Failed to generate QStash payload.');
        }

        await firstValueFrom(this.dataService.postToQStash(payload));
        item.status = 'synced';
        item.selected = false;
        this.syncSuccessCount++;
        this.addLog(`[QStash] Order #${item.orderId} successfully forwarded to Dashboard & Stocks DBs.`, 'success');
      } catch (err: any) {
        console.error(`Error pushing order #${item.orderId} to QStash:`, err);
        item.status = 'failed';
        item.errorMessage = err?.message || 'QStash push failed';
        this.syncFailCount++;
        this.addLog(`[QStash] Order #${item.orderId} failed: ${err?.message || err}`, 'error');
      }

      this.syncProgressPercentage = Math.round(((i + 1) / total) * 100);
      await new Promise((r) => setTimeout(r, 150));
    }

    this.isPushingToQStash = false;
    this.syncStatusMessage = `Sync Completed: ${this.syncSuccessCount} order(s) successfully pushed to QStash.${this.syncFailCount > 0 ? ` (${this.syncFailCount} failed)` : ''}`;
    this.addLog(
      `QStash push finished: ${this.syncSuccessCount} forwarded, ${this.syncFailCount} failed.`,
      this.syncFailCount === 0 ? 'success' : 'warn'
    );

    // Auto-refresh order comparison after 2.5s so QStash has time to deliver and the badges turn to 'In Other DB'
    setTimeout(() => {
      this.loadSyncOrders();
    }, 2500);
  }
}
