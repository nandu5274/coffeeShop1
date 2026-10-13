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
  error?: any;
}

const HASURA_MAIN_GRAPHQL_ENDPOINT = 'https://glorious-marten-67.hasura.app/v1/graphql';

const ARCHIVE_ORDER_GROUP_MUTATION = gql`
  mutation ArchiveOrderGroup($orderId: bigint!) {
    kubera_archive_order_group(args: { input_order_id: $orderId }) {
      message
      check_out_id
      order_ids
    }
  }
`;

const RESTORE_ORDER_GROUP_MUTATION = gql`
  mutation RestoreOrderGroup($orderId: bigint!) {
    kubera_restore_order_group(args: { input_order_id: $orderId }) {
      message
      check_out_id
      order_ids
    }
  }
`;

@Injectable({
  providedIn: 'root'
})
export class OrderArchiveService {
  constructor(
    private http: HttpClient,
    private apollo: Apollo
  ) {}

  /**
   * Executes kubera_archive_order_group custom function via Apollo (or fallback HttpClient)
   * Archives order, linked check_out_id orders, order items, and payment details.
   */
  archiveOrderGroup(orderId: number | string): Observable<ArchiveOrderGroupResult> {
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
  restoreOrderGroup(orderId: number | string): Observable<ArchiveOrderGroupResult> {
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
   * Complete workflow:
   * 1. Archives order, items, and payment details from main DB.
   * 2. Publishes deletion event to QStash queue for stock & payment databases.
   */
  deleteAndPublishOrder(orderId: number | string): Observable<OrderArchiveCompositeResponse> {
    return this.archiveOrderGroup(orderId).pipe(
      switchMap((archiveResult) => {
        // If order was not found in main table
        if (archiveResult.message && archiveResult.message.toLowerCase().includes('not found')) {
          return of({
            success: false,
            message: archiveResult.message,
            order_ids: archiveResult.order_ids,
            check_out_id: archiveResult.check_out_id,
            archiveData: archiveResult
          });
        }

        // Publish to QStash to delete downstream in stock & payment databases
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
}
