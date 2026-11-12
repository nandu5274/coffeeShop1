import { Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { DropboxService } from './dropbox.service';
import { GraphqlService } from './graphql.service';
import { SharedService } from './shared-service';

export interface MigrationOrderItem {
  fileName: string;
  filePath: string;
  category: 'paid' | 'approved';
  order: any;
  orderItems: any[];
  paidDetails?: any;
  status: 'pending' | 'checking' | 'already_in_db' | 'migrating' | 'migrated' | 'error';
  errorMessage?: string;
  dbOrderId?: number;
}

export interface MigrationStats {
  totalFound: number;
  paidCount: number;
  approvedCount: number;
  alreadyInDb: number;
  pendingMigration: number;
  migratedSuccess: number;
  failed: number;
}

@Injectable({
  providedIn: 'root'
})
export class DropboxMigrationService {
  constructor(
    private dropboxService: DropboxService,
    private graphqlService: GraphqlService,
    private sharedService: SharedService
  ) {}

  /**
   * Ping Hasura GraphQL engine to verify if the database is online and reachable.
   */
  async checkDatabaseHealth(): Promise<{ online: boolean; message: string }> {
    try {
      const res = await firstValueFrom(this.graphqlService.checkDatabaseHealth());
      if (res && res.data) {
        return { online: true, message: 'Hasura Database is online and ready for migration.' };
      }
      return { online: false, message: 'Database responded with an empty state.' };
    } catch (err: any) {
      console.error('Database health check failed:', err);
      const errMsg = err?.message || 'Cannot connect to Hasura Cloud.';
      return { online: false, message: `Database offline: ${errMsg}` };
    }
  }

  /**
   * Scans /orders/paid_orders/ in Dropbox and parses all paid order files (3-section CSVs).
   */
  async scanDropboxPaidOrders(onProgress?: (msg: string) => void): Promise<MigrationOrderItem[]> {
    const folderPath = '/orders/paid_orders/';
    if (onProgress) onProgress('Scanning Dropbox folder /orders/paid_orders/ ...');

    let entries: any[] = [];
    try {
      entries = await this.dropboxService.getFilesInFolder(folderPath);
    } catch (err) {
      console.error('Failed to list paid orders in Dropbox:', err);
      throw new Error('Could not access /orders/paid_orders/ in Dropbox. Please verify Dropbox credentials.');
    }

    if (!entries || entries.length === 0) {
      return [];
    }

    const parsedOrders: MigrationOrderItem[] = [];
    let count = 0;

    for (const file of entries) {
      count++;
      if (onProgress) {
        onProgress(`[Paid] Parsing (${count}/${entries.length}): ${file.name}`);
      }

      try {
        const fileData: any = await this.dropboxService.getFileData(file.path_display);
        if (!fileData || !fileData.fileBlob) {
          continue;
        }

        const respo = await this.sharedService.parseNestedCsvToObjectDynamic3THeader(fileData.fileBlob);
        const orderArr = respo?.headers1 || [];
        const itemsArr = respo?.headers2 || [];
        const paidArr = respo?.headers3 || [];

        const primaryOrder = orderArr.length > 0 ? orderArr[0] : {};
        const primaryPaid = paidArr.length > 0 ? paidArr[0] : {};

        parsedOrders.push({
          fileName: file.name,
          filePath: file.path_display,
          category: 'paid',
          order: primaryOrder,
          orderItems: itemsArr,
          paidDetails: primaryPaid,
          status: 'pending'
        });
      } catch (fileErr) {
        console.warn(`Could not parse paid Dropbox file ${file.name}:`, fileErr);
      }
    }

    return parsedOrders;
  }

  /**
   * Scans /orders/approved_orders/ in Dropbox and parses all active approved order files (2-section CSVs).
   */
  async scanDropboxApprovedOrders(onProgress?: (msg: string) => void): Promise<MigrationOrderItem[]> {
    const folderPath = '/orders/approved_orders/';
    if (onProgress) onProgress('Scanning Dropbox folder /orders/approved_orders/ ...');

    let entries: any[] = [];
    try {
      entries = await this.dropboxService.getFilesInFolder(folderPath);
    } catch (err) {
      console.error('Failed to list approved orders in Dropbox:', err);
      throw new Error('Could not access /orders/approved_orders/ in Dropbox.');
    }

    if (!entries || entries.length === 0) {
      return [];
    }

    const parsedOrders: MigrationOrderItem[] = [];
    let count = 0;

    for (const file of entries) {
      count++;
      if (onProgress) {
        onProgress(`[Approved] Parsing (${count}/${entries.length}): ${file.name}`);
      }

      try {
        const fileData: any = await this.dropboxService.getFileData(file.path_display);
        if (!fileData || !fileData.fileBlob) {
          continue;
        }

        const respo = await this.sharedService.parseNestedCsvToObject(fileData.fileBlob);
        const primaryOrder = respo?.headers1 || {};
        const itemsArr = respo?.headers2 || [];

        parsedOrders.push({
          fileName: file.name,
          filePath: file.path_display,
          category: 'approved',
          order: primaryOrder,
          orderItems: itemsArr,
          status: 'pending'
        });
      } catch (fileErr) {
        console.warn(`Could not parse approved Dropbox file ${file.name}:`, fileErr);
      }
    }

    return parsedOrders;
  }

  /**
   * Scans both Paid and Approved order folders in Dropbox.
   */
  async scanAllDropboxOrders(onProgress?: (msg: string) => void): Promise<MigrationOrderItem[]> {
    const paidOrders = await this.scanDropboxPaidOrders(onProgress);
    const approvedOrders = await this.scanDropboxApprovedOrders(onProgress);
    return [...paidOrders, ...approvedOrders];
  }

  /**
   * Check if a specific order_ref_id already exists in Hasura kubera_order.
   */
  async checkOrderExistsInDb(orderRefId: any): Promise<{ exists: boolean; dbId?: number }> {
    if (!orderRefId) return { exists: false };
    try {
      const res = await firstValueFrom(this.graphqlService.getOrderByRefId(orderRefId));
      const orders = res?.data?.kubera_order || [];
      if (orders.length > 0) {
        return { exists: true, dbId: orders[0].id };
      }
      return { exists: false };
    } catch (err) {
      console.warn('Error checking order existence in DB:', err);
      return { exists: false };
    }
  }

  /**
   * Migrates a single parsed Dropbox order (Paid or Approved) into Hasura:
   * - If Paid: Inserts into kubera_order (status 'paid'), adds kubera_payment_details, moves to /orders/migrated_paid_orders/
   * - If Approved: Inserts into kubera_order (status 'Approved'), items status 'progress', moves to /orders/migrated_approved_orders/
   */
  async migrateSingleOrder(
    item: MigrationOrderItem,
    archiveAfterSync: boolean = true
  ): Promise<{ success: boolean; dbOrderId?: number; message?: string }> {
    item.status = 'migrating';

    try {
      const isPaidCategory = item.category === 'paid';
      const orderData = item.order || {};
      const items = item.orderItems || [];
      const paid = item.paidDetails || {};

      const orderRefId = orderData.order_ref_id ? Number(orderData.order_ref_id) : Math.floor(Date.now() / 1000);

      // 1. Check if already in DB
      let existingDbId: number | undefined;
      const existCheck = await this.checkOrderExistsInDb(orderRefId);
      if (existCheck.exists && existCheck.dbId) {
        existingDbId = existCheck.dbId;
      }

      let insertedId = existingDbId;

      // 2. If not in DB, insert order + items
      if (!insertedId) {
        const orderSummary = parseFloat(orderData.order_summary_amount) || parseFloat(paid.actual_amount) || 0;
        const addAmount = parseFloat(orderData.order_additional_service_amount) || 0;
        const totalAmount = parseFloat(orderData.order_total_amount) || parseFloat(paid.paid_amount) || (orderSummary + addAmount);

        let tableNo = parseInt(orderData.table_no, 10);
        if (isNaN(tableNo)) tableNo = 1;

        const targetStatus = isPaidCategory ? 'paid' : 'Approved';
        const itemStatus = isPaidCategory ? 'paid' : 'progress';

        const dataList = items.map((i: any) => ({
          item_name: i.item_name || 'Item',
          item_description: i.item_description || '',
          item_cost: parseFloat(i.item_cost) || 0,
          item_quantity: parseInt(i.item_quantity, 10) || 1,
          order_ref_id: orderRefId,
          status: itemStatus
        }));

        const defaultComment = isPaidCategory ? '[MIGRATED FROM DROPBOX PAID]' : '[MIGRATED FROM DROPBOX APPROVED]';

        const kubera_order_insert_input: any = {
          order_status: targetStatus,
          table_no: tableNo,
          table_place: orderData.table_place || 'DINE_IN',
          order_ref_id: orderRefId,
          order_summary_amount: orderSummary,
          order_additional_service_amount: addAmount,
          order_total_amount: totalAmount,
          employee: orderData.employee || 'DROPBOX_MIGRATION',
          comments: orderData.comments || defaultComment,
          customer_number: orderData.customer_number || '',
          order_items: { data: dataList }
        };

        if (orderData.created_at) {
          kubera_order_insert_input.created_at = orderData.created_at;
        }

        const insertRes = await firstValueFrom(
          this.graphqlService.insertOrderWithItems(kubera_order_insert_input)
        );

        insertedId = insertRes?.data?.insert_kubera_order_one?.id;
        if (!insertedId) {
          throw new Error('Order creation succeeded in DB but ID was not returned.');
        }
      }

      // 3. For Paid orders: insert payment details in kubera_payment_details (only if newly inserted to prevent duplicate payment records)
      if (isPaidCategory && !existingDbId) {
        const actualAmount = parseFloat(paid.actual_amount) || parseFloat(orderData.order_total_amount) || 0;
        const paidAmount = parseFloat(paid.paid_amount) || parseFloat(orderData.order_total_amount) || actualAmount;
        const paymentMode = paid.mode || 'cash';
        const billNo = paid.bill_no ? String(paid.bill_no) : String(insertedId);
        const createdTime = paid.period || this.sharedService.updateCurrentDateTimeInIST();
        const createdAt = paid.created_at || this.sharedService.updateCurrentDateInIST();

        const paymentPayload = {
          actual_amount: actualAmount,
          paid_amount: paidAmount,
          order_id: String(insertedId),
          payment_mode: paymentMode,
          bill_no: billNo,
          created_time: createdTime,
          created_at: createdAt
        };

        try {
          await firstValueFrom(this.graphqlService.insertPaymentDetails(paymentPayload));
        } catch (payErr: any) {
          console.warn('Payment record insert warning (continuing):', payErr);
        }

        // Ensure status is "paid"
        try {
          await firstValueFrom(this.graphqlService.updateOrderStatus(insertedId, 'paid'));
        } catch (statusErr) {
          console.warn('Status update warning:', statusErr);
        }
      } else {
        // For Approved orders: ensure status is "Approved"
        try {
          await firstValueFrom(this.graphqlService.updateOrderStatus(insertedId, 'Approved'));
        } catch (statusErr) {
          console.warn('Status update warning:', statusErr);
        }
      }

      // 4. Archive file in Dropbox if requested
      if (archiveAfterSync && item.filePath) {
        let destPath = item.filePath;
        if (isPaidCategory) {
          destPath = item.filePath.replace('/orders/paid_orders/', '/orders/migrated_paid_orders/');
        } else {
          destPath = item.filePath.replace('/orders/approved_orders/', '/orders/migrated_approved_orders/');
        }

        try {
          await this.dropboxService.moveFile(item.filePath, destPath);
        } catch (moveErr) {
          console.warn(`Could not move Dropbox file ${item.fileName} to archive (ignored):`, moveErr);
        }
      }

      item.status = 'migrated';
      item.dbOrderId = insertedId;
      return { success: true, dbOrderId: insertedId };
    } catch (err: any) {
      console.error(`Migration failed for ${item.fileName}:`, err);
      item.status = 'error';
      item.errorMessage = err?.message || 'Database insert failed';
      return { success: false, message: item.errorMessage };
    }
  }
}
