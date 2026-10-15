import { Injectable } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Observable, of, throwError } from 'rxjs';
import { map, catchError } from 'rxjs/operators';
import { STOCKS_GRAPHQL_API, STOCKS_GRAPHQL_KEY } from '../common/constanst';

export interface StockItem {
  id: number;
  item_name: string;
  unit: string;
  warehouse_stock: number;
  counter_stock: number;
  reorder_level: number;
  updated_at: string;
}

export interface DailyStockLog {
  id: number;
  log_date: string;
  item_name: string;
  opening_stock: number;
  transferred_in: number;
  sold_quantity: number;
  closing_stock: number;
  actual_count?: number | null;
  updated_at?: string;
}

export interface StockEntry {
  id: number;
  item_name: string;
  stock_type: 'WAREHOUSE' | 'COUNTER';
  quantity: number;
  added_by: string;
  notes?: string;
  created_at: string;
}

@Injectable({
  providedIn: 'root'
})
export class StockService {
  private apiUrl = STOCKS_GRAPHQL_API;
  private adminSecret = STOCKS_GRAPHQL_KEY;

  constructor(private http: HttpClient) {}

  private getHeaders(): HttpHeaders {
    return new HttpHeaders({
      'Content-Type': 'application/json',
      'x-hasura-admin-secret': this.adminSecret
    });
  }

  private postGraphQL<T = any>(query: string, variables: any = {}): Observable<T> {
    const body = { query, variables };
    return this.http.post<any>(this.apiUrl, body, { headers: this.getHeaders() }).pipe(
      map((response) => {
        if (response.errors && response.errors.length > 0) {
          throw new Error(response.errors[0].message || 'GraphQL Stock Error');
        }
        return response.data;
      })
    );
  }

  getTodayDateString(): string {
    const now = new Date();
    const istTimeStr = now.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' });
    const today = new Date(istTimeStr);
    if (today.getHours() < 5) {
      // Restaurant operates till 1:00 AM; transactions before 5 AM belong to previous day's shift
      today.setDate(today.getDate() - 1);
    }
    const yyyy = today.getFullYear();
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const dd = String(today.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  /**
   * Fetches all tracked stock items (live balances)
   */
  getStocks(): Observable<StockItem[]> {
    const query = `
      query GetStocks {
        kubera_stocks(order_by: {item_name: asc}) {
          id
          item_name
          unit
          warehouse_stock
          counter_stock
          reorder_level
          updated_at
        }
      }
    `;
    return this.postGraphQL(query).pipe(
      map((data) => (data?.kubera_stocks || []).map((s: any) => ({
        ...s,
        warehouse_stock: parseFloat(s.warehouse_stock) || 0,
        counter_stock: parseFloat(s.counter_stock) || 0,
        reorder_level: parseFloat(s.reorder_level) || 0
      })))
    );
  }

  /**
   * Fetches today's daily stock logs for a given date (defaults to today)
   */
  getDailyLogs(dateStr?: string): Observable<DailyStockLog[]> {
    const targetDate = dateStr || this.getTodayDateString();
    const query = `
      query GetDailyLogs($logDate: date!) {
        kubera_daily_stock_logs(where: {log_date: {_eq: $logDate}}, order_by: {item_name: asc}) {
          id
          log_date
          item_name
          opening_stock
          transferred_in
          sold_quantity
          closing_stock
          actual_count
          updated_at
        }
      }
    `;
    return this.postGraphQL(query, { logDate: targetDate }).pipe(
      map((data) => (data?.kubera_daily_stock_logs || []).map((l: any) => ({
        ...l,
        opening_stock: parseFloat(l.opening_stock) || 0,
        transferred_in: parseFloat(l.transferred_in) || 0,
        sold_quantity: parseFloat(l.sold_quantity) || 0,
        closing_stock: parseFloat(l.closing_stock) || 0,
        actual_count: l.actual_count !== null && l.actual_count !== undefined ? parseFloat(l.actual_count) : null
      })))
    );
  }

  /**
   * Fetches historical daily stock logs
   */
  getHistoricalDailyLogs(limit: number = 50): Observable<DailyStockLog[]> {
    const query = `
      query GetHistoricalLogs($limit: Int!) {
        kubera_daily_stock_logs(order_by: [{log_date: desc}, {item_name: asc}], limit: $limit) {
          id
          log_date
          item_name
          opening_stock
          transferred_in
          sold_quantity
          closing_stock
          actual_count
          updated_at
        }
      }
    `;
    return this.postGraphQL(query, { limit }).pipe(
      map((data) => (data?.kubera_daily_stock_logs || []).map((l: any) => ({
        ...l,
        opening_stock: parseFloat(l.opening_stock) || 0,
        transferred_in: parseFloat(l.transferred_in) || 0,
        sold_quantity: parseFloat(l.sold_quantity) || 0,
        closing_stock: parseFloat(l.closing_stock) || 0,
        actual_count: l.actual_count !== null && l.actual_count !== undefined ? parseFloat(l.actual_count) : null
      })))
    );
  }

  /**
   * Fetches user audit trail (who added what stock)
   */
  getStockEntries(limit: number = 30): Observable<StockEntry[]> {
    const query = `
      query GetStockEntries($limit: Int!) {
        kubera_stock_entries(order_by: {created_at: desc}, limit: $limit) {
          id
          item_name
          stock_type
          quantity
          added_by
          notes
          created_at
        }
      }
    `;
    return this.postGraphQL(query, { limit }).pipe(
      map((data) => (data?.kubera_stock_entries || []).map((e: any) => ({
        ...e,
        quantity: parseFloat(e.quantity) || 0
      })))
    );
  }

  /**
   * Checks if today's stock entry exists
   * Returns true if today has at least 1 log entry
   */
  checkTodayStockStatus(): Observable<boolean> {
    const today = this.getTodayDateString();
    return this.getDailyLogs(today).pipe(
      map((logs) => logs.length > 0),
      catchError(() => of(false))
    );
  }

  /**
   * Refill Fridge/Counter from Warehouse:
   * 1. Deducts quantity from warehouse_stock
   * 2. Adds quantity to counter_stock
   * 3. Logs who did it in kubera_stock_entries
   * 4. Updates today's daily log (transferred_in & closing_stock)
   */
  refillCounterFromWarehouse(
    itemName: string,
    quantity: number,
    addedBy: string,
    currentCounterStock: number = 0,
    notes: string = 'Refilled to fridge from warehouse'
  ): Observable<any> {
    if (quantity <= 0) {
      return throwError(() => new Error('Quantity must be greater than zero'));
    }

    const today = this.getTodayDateString();
    const negQty = -Math.abs(quantity);
    const posQty = Math.abs(quantity);

    const query = `
      mutation RefillCounter(
        $itemName: String!,
        $negQty: numeric!,
        $posQty: numeric!,
        $entry: kubera_stock_entries_insert_input!,
        $dailyLog: kubera_daily_stock_logs_insert_input!
      ) {
        update_stocks: update_kubera_stocks(
          where: {item_name: {_eq: $itemName}},
          _inc: {warehouse_stock: $negQty, counter_stock: $posQty}
        ) {
          affected_rows
          returning {
            id
            item_name
            warehouse_stock
            counter_stock
          }
        }
        insert_entry: insert_kubera_stock_entries_one(object: $entry) {
          id
          item_name
          quantity
          added_by
          created_at
        }
        insert_daily: insert_kubera_daily_stock_logs_one(
          object: $dailyLog,
          on_conflict: {
            constraint: uq_daily_item,
            update_columns: [transferred_in, closing_stock]
          }
        ) {
          id
          item_name
          transferred_in
          closing_stock
        }
      }
    `;

    const variables = {
      itemName,
      negQty,
      posQty,
      entry: {
        item_name: itemName,
        stock_type: 'COUNTER',
        quantity: posQty,
        added_by: addedBy || 'Staff',
        notes
      },
      dailyLog: {
        log_date: today,
        item_name: itemName,
        opening_stock: currentCounterStock,
        transferred_in: posQty,
        sold_quantity: 0,
        closing_stock: currentCounterStock + posQty
      }
    };

    return this.postGraphQL(query, variables);
  }

  /**
   * Add Bulk Inward Stock from Vendor to Warehouse:
   * 1. Increments warehouse_stock
   * 2. Logs user entry in kubera_stock_entries
   */
  addWarehouseStock(
    itemName: string,
    quantity: number,
    addedBy: string,
    notes: string = 'Bulk stock inward from vendor'
  ): Observable<any> {
    if (quantity <= 0) {
      return throwError(() => new Error('Quantity must be greater than zero'));
    }

    const posQty = Math.abs(quantity);

    const query = `
      mutation AddWarehouseStock(
        $itemName: String!,
        $posQty: numeric!,
        $entry: kubera_stock_entries_insert_input!
      ) {
        update_stocks: update_kubera_stocks(
          where: {item_name: {_eq: $itemName}},
          _inc: {warehouse_stock: $posQty}
        ) {
          affected_rows
          returning {
            id
            item_name
            warehouse_stock
            counter_stock
          }
        }
        insert_entry: insert_kubera_stock_entries_one(object: $entry) {
          id
          item_name
          quantity
          added_by
          created_at
        }
      }
    `;

    const variables = {
      itemName,
      posQty,
      entry: {
        item_name: itemName,
        stock_type: 'WAREHOUSE',
        quantity: posQty,
        added_by: addedBy || 'Manager',
        notes
      }
    };

    return this.postGraphQL(query, variables);
  }

  /**
   * Creates or registers a new item to track in stocks
   */
  addNewStockItem(item: {
    item_name: string;
    unit: string;
    warehouse_stock: number;
    counter_stock: number;
    reorder_level: number;
  }, addedBy: string): Observable<any> {
    const query = `
      mutation AddNewItem($object: kubera_stocks_insert_input!, $entry: kubera_stock_entries_insert_input!) {
        insert_kubera_stocks_one(object: $object) {
          id
          item_name
          unit
          warehouse_stock
          counter_stock
          reorder_level
        }
        insert_kubera_stock_entries_one(object: $entry) {
          id
          created_at
        }
      }
    `;

    const variables = {
      object: {
        item_name: item.item_name.trim(),
        unit: item.unit || 'pcs',
        warehouse_stock: item.warehouse_stock || 0,
        counter_stock: item.counter_stock || 0,
        reorder_level: item.reorder_level || 50
      },
      entry: {
        item_name: item.item_name.trim(),
        stock_type: 'WAREHOUSE',
        quantity: item.warehouse_stock || 0,
        added_by: addedBy || 'Staff',
        notes: `Initial registration of item: ${item.item_name}`
      }
    };

    return this.postGraphQL(query, variables);
  }

  /**
   * Action when no refill is needed today:
   * Carries forward current counter stock as today's opening stock with transferred_in = 0.
   */
  proceedWithExistingStock(stocks: StockItem[], addedBy: string = 'Staff'): Observable<any> {
    const today = this.getTodayDateString();

    const logs = stocks.map((s) => ({
      log_date: today,
      item_name: s.item_name,
      opening_stock: s.counter_stock,
      transferred_in: 0,
      sold_quantity: 0,
      closing_stock: s.counter_stock
    }));

    const query = `
      mutation ProceedWithExistingStock(
        $logs: [kubera_daily_stock_logs_insert_input!]!,
        $entry: kubera_stock_entries_insert_input!
      ) {
        insert_kubera_daily_stock_logs(
          objects: $logs,
          on_conflict: {
            constraint: uq_daily_item,
            update_columns: [updated_at]
          }
        ) {
          affected_rows
        }
        insert_kubera_stock_entries_one(object: $entry) {
          id
          created_at
        }
      }
    `;

    const variables = {
      logs,
      entry: {
        item_name: stocks.length > 0 ? stocks[0].item_name : 'All Items',
        stock_type: 'COUNTER',
        quantity: 0,
        added_by: addedBy,
        notes: 'Confirmed existing counter stock - No refill needed today'
      }
    };

    return this.postGraphQL(query, variables);
  }

  /**
   * Update EOD Physical Count entered by staff at closing
   */
  updateEodActualCount(logId: number, actualCount: number): Observable<any> {
    const query = `
      mutation UpdateEodActualCount($id: Int!, $actualCount: numeric!) {
        update_kubera_daily_stock_logs_by_pk(
          pk_columns: {id: $id},
          _set: {actual_count: $actualCount}
        ) {
          id
          item_name
          actual_count
          closing_stock
          sold_quantity
        }
      }
    `;
    return this.postGraphQL(query, { id: logId, actualCount });
  }
}
