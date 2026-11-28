import { Injectable } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Apollo } from 'apollo-angular';
import { gql } from 'graphql-tag';
import { Observable, from, of, throwError } from 'rxjs';
import { catchError, map, switchMap } from 'rxjs/operators';
import {
  GRAPHQL_KEY,
  PAYMENT_HASURA_ADMIN_SECRET,
  ORDER_DELETE_QSTASH_URL,
  ORDER_DELETE_QSTASH_TOKEN,
  ORDER_DELETE_QSTASH_TOPIC
} from '../common/constanst';
import { ORDER_DELETE_PASSWORD } from '../common/vault';
import { DataService } from './data.service';

export interface ArchiveOrderGroupResult {
  message: string;
  check_out_id: string | null;
  order_ids: string;
}

export interface OrderArchiveCompositeResponse {
  success: boolean;
  message: string;
  check_out_id?: string | null;
  order_ids?: string;
  archiveData?: ArchiveOrderGroupResult;
  qstashData?: any;
  restoredPayload?: any;
  error?: any;
}

const HASURA_MAIN_GRAPHQL_ENDPOINT = 'https://glorious-marten-67.hasura.app/v1/graphql';

@Injectable({
  providedIn: 'root'
})
export class OrderArchiveService {
  constructor(
    private http: HttpClient,
    private apollo: Apollo,
    private dataService: DataService
  ) {}

  /**
   * Executes kubera_archive_order_group custom function
   * Archives order, linked check_out_id orders, order items, and payment details.
   */
  archiveOrderGroup(orderId: number | string, password?: string): Observable<ArchiveOrderGroupResult> {
    if (password !== undefined && password.trim() !== ORDER_DELETE_PASSWORD) {
      return throwError(() => new Error('Invalid authorization password.'));
    }

    const numericOrderId = Number(orderId);
    if (!numericOrderId || isNaN(numericOrderId)) {
      return throwError(() => new Error('Invalid Order ID provided'));
    }

    const headers = new HttpHeaders({
      'Content-Type': 'application/json',
      'x-hasura-admin-secret': GRAPHQL_KEY
    });

    const body = {
      query: `
        mutation ArchiveOrderGroup($orderId: bigint!) {
          kubera_archive_order_group(args: { input_order_id: $orderId }) {
            message
            check_out_id
            order_ids
          }
        }
      `,
      variables: {
        orderId: numericOrderId
      }
    };

    return this.http.post<any>(HASURA_MAIN_GRAPHQL_ENDPOINT, body, { headers }).pipe(
      map((response) => {
        if (response.errors && response.errors.length > 0) {
          throw new Error(response.errors[0].message || 'GraphQL Archive error');
        }
        const dataList = response?.data?.kubera_archive_order_group || [];
        if (dataList.length > 0) {
          return dataList[0] as ArchiveOrderGroupResult;
        }
        return {
          message: 'Operation completed',
          check_out_id: null,
          order_ids: String(orderId)
        };
      })
    );
  }

  /**
   * Executes kubera_restore_order_group custom function to restore archived orders
   */
  restoreOrderGroup(orderId: number | string, password?: string): Observable<ArchiveOrderGroupResult> {
    if (password !== undefined && password.trim() !== ORDER_DELETE_PASSWORD) {
      return throwError(() => new Error('Invalid authorization password.'));
    }

    const numericOrderId = Number(orderId);
    if (!numericOrderId || isNaN(numericOrderId)) {
      return throwError(() => new Error('Invalid Order ID provided'));
    }

    const headers = new HttpHeaders({
      'Content-Type': 'application/json',
      'x-hasura-admin-secret': GRAPHQL_KEY
    });

    const body = {
      query: `
        mutation RestoreOrderGroup($orderId: bigint!) {
          kubera_restore_order_group(args: { input_order_id: $orderId }) {
            message
            check_out_id
            order_ids
          }
        }
      `,
      variables: {
        orderId: numericOrderId
      }
    };

    return this.http.post<any>(HASURA_MAIN_GRAPHQL_ENDPOINT, body, { headers }).pipe(
      map((response) => {
        if (response.errors && response.errors.length > 0) {
          throw new Error(response.errors[0].message || 'GraphQL Restore error');
        }
        const dataList = response?.data?.kubera_restore_order_group || [];
        if (dataList.length > 0) {
          return dataList[0] as ArchiveOrderGroupResult;
        }
        return {
          message: 'Operation completed',
          check_out_id: null,
          order_ids: String(orderId)
        };
      })
    );
  }

  /**
   * Publishes delete event to QStash topic DeleteOrder
   * QStash forwards this to both Payment DB and Stock DB REST endpoints
   */
  publishDeleteToQStash(orderId: number | string): Observable<any> {
    const publishUrl = `${ORDER_DELETE_QSTASH_URL}/v2/publish/${ORDER_DELETE_QSTASH_TOPIC}`;

    const headers = {
      Authorization: `Bearer ${ORDER_DELETE_QSTASH_TOKEN}`,
      'Content-Type': 'application/json',
      'Upstash-Forward-Content-Type': 'application/json',
      'Upstash-Forward-x-hasura-admin-secret': PAYMENT_HASURA_ADMIN_SECRET
    };

    const payload = {
      input_order_id: String(orderId).trim()
    };

    return this.http.post<any>(publishUrl, payload, { headers });
  }

  /**
   * Complete Delete & Archive workflow:
   * 1. Archives order, items, and payment details from main DB.
   * 2. Publishes deletion event to QStash queue (DeleteOrder topic) for stock & payment databases.
   */
  deleteAndPublishOrder(orderId: number | string): Observable<OrderArchiveCompositeResponse> {
    return this.archiveOrderGroup(orderId).pipe(
      switchMap((archiveResult) => {
        if (archiveResult.message && archiveResult.message.toLowerCase().includes('not found')) {
          return of({
            success: false,
            message: archiveResult.message,
            order_ids: archiveResult.order_ids,
            check_out_id: archiveResult.check_out_id,
            archiveData: archiveResult
          });
        }

        return this.publishDeleteToQStash(orderId).pipe(
          map((qstashResult) => ({
            success: true,
            message: archiveResult.message,
            check_out_id: archiveResult.check_out_id,
            order_ids: archiveResult.order_ids,
            archiveData: archiveResult,
            qstashData: qstashResult
          })),
          catchError((qstashError) => {
            console.error('QStash publishing failed after order archiving:', qstashError);
            return of({
              success: true,
              message: `${archiveResult.message} (Warning: QStash publish error: ${qstashError?.message || 'Failed'})`,
              check_out_id: archiveResult.check_out_id,
              order_ids: archiveResult.order_ids,
              archiveData: archiveResult,
              error: qstashError
            });
          })
        );
      }),
      catchError((err) => {
        console.error('Error during archive & publish pipeline:', err);
        return of({
          success: false,
          message: err?.message || 'Failed to archive order',
          error: err
        });
      })
    );
  }

  /**
   * Fetches restored order details (orders, items, payments) from the main Hasura database
   */
  fetchRestoredOrderDetails(orderIds: number[]): Observable<{ orders: any[]; items: any[]; payments: any[] }> {
    if (!orderIds || orderIds.length === 0) {
      return of({ orders: [], items: [], payments: [] });
    }

    const headers = new HttpHeaders({
      'Content-Type': 'application/json',
      'x-hasura-admin-secret': GRAPHQL_KEY
    });

    const paymentOrConditions = orderIds.map((id) => ({
      order_id: { _like: `%${id}%` }
    }));

    const query = `
      query GetRestoredRecords($orderIds: [Int!]!, $paymentConditions: [kubera_payment_details_bool_exp!]!) {
        kubera_order(where: { id: { _in: $orderIds } }) {
          id
          order_ref_id
          table_no
          table_place
          customer_number
          employee
          order_status
          check_out_id
          comments
          created_at
          updated_at
          order_items {
            id
            order_id
            order_ref_id
            item_name
            item_description
            item_quantity
            status
            created_at
            updated_at
          }
        }
        kubera_payment_details(where: { _or: $paymentConditions }) {
          id
          order_id
          bill_no
          payment_mode
          actual_amount
          paid_amount
          created_at
          created_time
        }
      }
    `;

    const body = {
      query,
      variables: {
        orderIds,
        paymentConditions: paymentOrConditions
      }
    };

    return this.http.post<any>(HASURA_MAIN_GRAPHQL_ENDPOINT, body, { headers }).pipe(
      map((res) => {
        const orders = res?.data?.kubera_order || [];
        const payments = res?.data?.kubera_payment_details || [];
        const items: any[] = [];

        orders.forEach((o: any) => {
          if (o.order_items && Array.isArray(o.order_items)) {
            items.push(...o.order_items);
          }
        });

        return { orders, items, payments };
      }),
      catchError((err) => {
        console.error('Error fetching restored order details:', err);
        return of({ orders: [], items: [], payments: [] });
      })
    );
  }

  /**
   * Formats the restored order data into the standard create order QStash payload:
   * { orderData, itemData, paymentData }
   */
  buildExistingCreateOrderQStashPayload(orders: any[], items: any[], payments: any[], fallbackOrderId?: number): any {
    const parseTableNo = (val: any): number => {
      if (val === null || val === undefined || val === '') return 0;
      const num = Number(val);
      return isNaN(num) ? 0 : num;
    };

    const primaryOrderId = (orders && orders[0]?.id) ? Number(orders[0].id) : (fallbackOrderId || null);
    const orderIdsStr = orders && orders.length > 0 
      ? orders.map((o: any) => o.id).join(', ') 
      : String(primaryOrderId || '');

    const orderData = (orders || []).map((o: any) => ({
      id: Number(o.id),
      order_ref_id: o.order_ref_id ? Number(o.order_ref_id) : 0,
      table_no: parseTableNo(o.table_no),
      table_place: o.table_place || '',
      customer_number: o.customer_number || '',
      employee: o.employee || '',
      order_status: o.order_status || 'paid',
      check_out_id: o.check_out_id ? String(o.check_out_id) : '',
      comments: o.comments || '',
      created_at: o.created_at || new Date().toISOString(),
      updated_at: o.updated_at || new Date().toISOString()
    }));

    const itemData = (items || []).map((item: any) => {
      const matchingOrder = (orders || []).find((o: any) => Number(o.id) === Number(item.order_id));
      const orderRefId = matchingOrder ? matchingOrder.order_ref_id : (orders && orders[0]?.order_ref_id);

      return {
        order_ref_id: orderRefId ? Number(orderRefId) : null,
        order_id: item.order_id ? Number(item.order_id) : primaryOrderId,
        item_name: item.item_name || '',
        item_description: item.item_description || '',
        item_quantity: item.item_quantity ? Number(item.item_quantity) : 0,
        status: item.status || 'Preparing',
        created_at: item.created_at || new Date().toISOString(),
        updated_at: item.updated_at || new Date().toISOString()
      };
    });

    const paymentData = (payments || []).map((p: any) => {
      const mode = p.payment_mode === 'online' ? 'Card' : (p.payment_mode === 'cash' ? 'Cash' : (p.payment_mode || 'Cash'));
      return {
        order_id: p.order_id ? String(p.order_id) : orderIdsStr,
        bill_no: p.bill_no ? String(p.bill_no) : '',
        payment_mode: mode,
        actual_amount: Number(p.actual_amount) || 0,
        paid_amount: Number(p.paid_amount) || 0,
        created_at: p.created_at || new Date().toISOString(),
        created_time: p.created_time || new Date().toISOString(),
        payment_detail_id_ref: p.id ? Number(p.id) : undefined
      };
    });

    return {
      orderData,
      itemData,
      paymentData
    };
  }

  /**
   * Publishes payload to the existing create order QStash flow (datadump)
   * This sends to both:
   * - https://alive-bedbug-11.hasura.app/api/rest/orderdump (Payment DB)
   * - https://tolerant-mule-47.hasura.app/api/rest/stockdump (Stock DB)
   */
  publishToExistingCreateOrderQStash(payload: any): Observable<any> {
    return this.dataService.postToQStash(payload);
  }

  /**
   * Complete Restore Order & Existing QStash publish pipeline:
   * 1. Restores order group from archive tables to active tables (kubera_restore_order_group).
   * 2. Fetches restored order details (orders, items, payment details).
   * 3. Formats payload matching existing create order flow.
   * 4. Publishes to existing QStash create order queue (datadump) to sync Stock and Payment databases.
   */
  restoreOrderAndPublishToExistingQStash(orderId: number | string, password?: string): Observable<OrderArchiveCompositeResponse> {
    if (password !== undefined && password.trim() !== ORDER_DELETE_PASSWORD) {
      return throwError(() => new Error('Invalid authorization password.'));
    }

    const numericOrderId = Number(orderId);

    return this.restoreOrderGroup(numericOrderId, password).pipe(
      switchMap((restoreResult) => {
        if (restoreResult.message && restoreResult.message.toLowerCase().includes('not found')) {
          return of({
            success: false,
            message: restoreResult.message,
            order_ids: restoreResult.order_ids,
            check_out_id: restoreResult.check_out_id,
            archiveData: restoreResult
          });
        }

        // Parse order IDs returned by restore_order_group
        let orderIdsList: number[] = [];
        if (restoreResult.order_ids) {
          orderIdsList = restoreResult.order_ids
            .split(',')
            .map((s) => Number(s.trim()))
            .filter((n) => !isNaN(n) && n > 0);
        }
        if (orderIdsList.length === 0) {
          orderIdsList = [numericOrderId];
        }

        // Fetch restored records to build payload for the existing create order flow
        return this.fetchRestoredOrderDetails(orderIdsList).pipe(
          switchMap(({ orders, items, payments }) => {
            const qstashPayload = this.buildExistingCreateOrderQStashPayload(orders, items, payments, numericOrderId);

            // Publish to existing QStash endpoint (datadump)
            return this.publishToExistingCreateOrderQStash(qstashPayload).pipe(
              map((qstashRes) => ({
                success: true,
                message: restoreResult.message,
                check_out_id: restoreResult.check_out_id,
                order_ids: restoreResult.order_ids,
                archiveData: restoreResult,
                qstashData: qstashRes,
                restoredPayload: qstashPayload
              })),
              catchError((qstashErr) => {
                console.error('Existing QStash flow publishing failed for restored order:', qstashErr);
                return of({
                  success: true,
                  message: `${restoreResult.message} (Note: QStash create order publish warning: ${qstashErr?.message || 'Check queue'})`,
                  check_out_id: restoreResult.check_out_id,
                  order_ids: restoreResult.order_ids,
                  archiveData: restoreResult,
                  restoredPayload: qstashPayload,
                  error: qstashErr
                });
              })
            );
          })
        );
      }),
      catchError((err) => {
        console.error('Error during restore order and QStash pipeline:', err);
        return of({
          success: false,
          message: err?.message || 'Failed to restore order',
          error: err
        });
      })
    );
  }
}
