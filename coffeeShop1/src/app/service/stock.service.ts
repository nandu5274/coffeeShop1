import { Injectable } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Observable, of, throwError } from 'rxjs';
import { map, catchError, switchMap } from 'rxjs/operators';
import { 
  STOCKS_GRAPHQL_API, 
  STOCKS_GRAPHQL_KEY, 
  KUBERA_ACCOUNT_MENU_GRAPHQL_QUERY_API, 
  KUBERA_ACCOUNT_MENU_GRAPHQL_KEY,
  UPSTASH_REDIS_REST_URL,
  UPSTASH_REDIS_REST_TOKEN,
  ENABLE_REDIS_CACHE
} from '../common/constanst';

export interface MenuItemSummary {
  name: string;
  category: string;
  cost?: number;
}

export interface StockItem {
  id: number;
  item_name: string;
  unit: string;
  warehouse_stock: number;
  counter_stock: number;
  reorder_level: number;
  updated_at: string;
}

export interface RecipeIngredient {
  id?: number;
  menu_item_name: string;
  stock_item_name: string;
  quantity_required: number;
  unit: string;
  notes?: string;
  created_at?: string;
}

export interface DeductionResult {
  order_ref: string;
  deducted: { item_name: string; deducted: number; remaining?: number; success: boolean }[];
  skipped: { item_name: string; reason: string; success: boolean }[];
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
  private queryApiUrl = STOCKS_GRAPHQL_API.replace('/v1/graphql', '/v2/query');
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

  // ------------------------------------------------------------------------------
  // RECIPES & AUTOMATED STOCK DEDUCTION
  // ------------------------------------------------------------------------------

  private postSql<T = any>(sql: string): Observable<T> {
    const body = {
      type: 'run_sql',
      args: {
        source: 'cafe kubera stocks',
        sql
      }
    };
    return this.http.post<any>(this.queryApiUrl, body, { headers: this.getHeaders() }).pipe(
      map((response) => {
        if (response.error) {
          throw new Error(response.error || 'SQL Execution Error');
        }
        return response;
      })
    );
  }

  /**
   * Fetches all registered recipe ingredients
   */
  getRecipeIngredients(): Observable<RecipeIngredient[]> {
    const query = `
      query GetRecipeIngredients {
        kubera_recipe_ingredients(order_by: [{menu_item_name: asc}, {stock_item_name: asc}]) {
          id
          menu_item_name
          stock_item_name
          quantity_required
          unit
          notes
          created_at
        }
      }
    `;
    return this.postGraphQL(query).pipe(
      map((data) => (data?.kubera_recipe_ingredients || []).map((r: any) => ({
        ...r,
        quantity_required: parseFloat(r.quantity_required) || 0
      }))),
      catchError((err) => {
        console.warn('Error fetching recipe ingredients:', err);
        return of([]);
      })
    );
  }

  /**
   * Fetches recipe ingredients for a list of menu item names
   */
  getRecipesForMenuItems(menuItemNames: string[]): Observable<RecipeIngredient[]> {
    if (!menuItemNames || menuItemNames.length === 0) return of([]);
    const query = `
      query GetRecipesForItems($menuItems: [String!]!) {
        kubera_recipe_ingredients(where: {menu_item_name: {_in: $menuItems}}) {
          id
          menu_item_name
          stock_item_name
          quantity_required
          unit
          notes
        }
      }
    `;
    return this.postGraphQL(query, { menuItems: menuItemNames }).pipe(
      map((data) => (data?.kubera_recipe_ingredients || []).map((r: any) => ({
        ...r,
        quantity_required: parseFloat(r.quantity_required) || 0
      }))),
      catchError((err) => {
        console.warn('Error fetching recipes for items:', err);
        return of([]);
      })
    );
  }

  /**
   * Saves or replaces recipe ingredients for a given menu item
   */
  saveRecipeIngredients(
    menuItemName: string,
    ingredients: { stock_item_name: string; quantity_required: number; unit?: string; notes?: string }[]
  ): Observable<any> {
    const trimmedName = (menuItemName || '').trim();
    if (!trimmedName) return of(null);

    const query = `
      mutation ReplaceRecipeIngredients(
        $menuItemName: String!,
        $objects: [kubera_recipe_ingredients_insert_input!]!
      ) {
        delete_kubera_recipe_ingredients(where: {menu_item_name: {_eq: $menuItemName}}) {
          affected_rows
        }
        insert_kubera_recipe_ingredients(objects: $objects) {
          affected_rows
          returning {
            id
            menu_item_name
            stock_item_name
            quantity_required
            unit
          }
        }
      }
    `;
    const objects = (ingredients || [])
      .filter((i) => i.stock_item_name && i.quantity_required > 0)
      .map((i) => ({
        menu_item_name: trimmedName,
        stock_item_name: i.stock_item_name.trim(),
        quantity_required: Number(i.quantity_required) || 1,
        unit: i.unit || 'pcs',
        notes: i.notes || ''
      }));

    return this.postGraphQL(query, { menuItemName: trimmedName, objects });
  }

  /**
   * Deletes all recipe ingredients for a menu item
   */
  deleteRecipeForMenuItem(menuItemName: string): Observable<any> {
    const trimmedName = (menuItemName || '').trim();
    if (!trimmedName) return of(null);
    const query = `
      mutation DeleteRecipe($menuItemName: String!) {
        delete_kubera_recipe_ingredients(where: {menu_item_name: {_eq: $menuItemName}}) {
          affected_rows
        }
      }
    `;
    return this.postGraphQL(query, { menuItemName: trimmedName });
  }

  /**
   * Fetches menu catalog from Upstash Redis cache (fast 0ms cache hit).
   */
  private fetchRedisMenuData(): Observable<any> {
    if (!ENABLE_REDIS_CACHE) {
      return of(null);
    }
    const headers = new HttpHeaders({
      'Authorization': `Bearer ${UPSTASH_REDIS_REST_TOKEN}`,
      'Content-Type': 'application/json'
    });
    return this.http.post<any>(UPSTASH_REDIS_REST_URL, ['GET', 'menu_data'], { headers }).pipe(
      map((response) => {
        if (response && response.result) {
          try {
            return JSON.parse(response.result);
          } catch (e) {
            console.warn('Failed to parse Redis menu cache JSON:', e);
          }
        }
        return null;
      }),
      catchError((err) => {
        console.warn('Redis menu cache lookup error (falling back to Hasura):', err);
        return of(null);
      })
    );
  }

  /**
   * Caches raw menu data in Redis asynchronously for future fast hits.
   */
  private setRedisMenuData(menuData: any): void {
    if (!ENABLE_REDIS_CACHE || !menuData) return;
    const headers = new HttpHeaders({
      'Authorization': `Bearer ${UPSTASH_REDIS_REST_TOKEN}`,
      'Content-Type': 'application/json'
    });
    this.http.post<any>(
      UPSTASH_REDIS_REST_URL, 
      ['SET', 'menu_data', JSON.stringify(menuData)], 
      { headers }
    ).subscribe({
      next: () => console.log('Menu catalog cached in Redis successfully.'),
      error: (e) => console.warn('Failed to update Redis menu cache:', e)
    });
  }

  /**
   * Parses menu structure into a flat, sorted array of MenuItemSummary.
   */
  private parseMenuItems(response: any): MenuItemSummary[] {
    const rawMenu = response?.menu_json_mv?.[0]?.menu_json?.menu || response?.menu || [];
    const items: MenuItemSummary[] = [];
    const seen = new Set<string>();

    if (Array.isArray(rawMenu)) {
      rawMenu.forEach((course: any) => {
        const categoryName = (course?.course?.type || course?.type || 'Other').trim();
        const courseItems = course?.course?.items || course?.items || [];
        if (Array.isArray(courseItems)) {
          courseItems.forEach((it: any) => {
            const name = (it?.name || '').trim();
            if (name && !seen.has(name.toLowerCase())) {
              seen.add(name.toLowerCase());
              items.push({
                name,
                category: categoryName || 'Other',
                cost: typeof it.cost === 'number' ? it.cost : Number(it.cost) || 0
              });
            }
          });
        }
      });
    }

    return items.sort((a, b) => {
      if (a.category !== b.category) {
        return a.category.localeCompare(b.category);
      }
      return a.name.localeCompare(b.name);
    });
  }

  /**
   * Fetches the live menu catalog for recipe mapping:
   * 1. Checks Upstash Redis cache first ('menu_data') for near-instant retrieval.
   * 2. If Redis cache miss, falls back to Hasura Menu REST API and updates Redis.
   */
  getMenuItems(): Observable<MenuItemSummary[]> {
    return this.fetchRedisMenuData().pipe(
      switchMap((cached) => {
        if (cached) {
          const parsedCached = this.parseMenuItems(cached);
          if (parsedCached.length > 0) {
            console.log(`⚡ Retrieved ${parsedCached.length} menu items from Redis cache.`);
            return of(parsedCached);
          }
        }

        console.log('Redis cache miss: fetching menu catalog from Hasura API...');
        const headers = new HttpHeaders({
          'Content-Type': 'application/json',
          'x-hasura-admin-secret': KUBERA_ACCOUNT_MENU_GRAPHQL_KEY
        });

        return this.http.get<any>(KUBERA_ACCOUNT_MENU_GRAPHQL_QUERY_API, { headers }).pipe(
          map((response) => {
            this.setRedisMenuData(response);
            return this.parseMenuItems(response);
          }),
          catchError((err) => {
            console.error('Error fetching live menu items for recipe mapping:', err);
            return of([]);
          })
        );
      }),
      catchError((err) => {
        console.error('Error in getMenuItems pipeline:', err);
        return of([]);
      })
    );
  }

  /**
   * Deducts stock for approved order items:
   * 1. Resolves recipes: if item has recipe ingredients in kubera_recipe_ingredients,
   *    expands to raw ingredients (quantity_required * item_quantity).
   * 2. If no recipe is mapped, falls back to direct 1:1 match with kubera_stocks.
   * 3. RULE: If an ingredient or item is NOT in kubera_stocks, skips it cleanly and leaves it.
   *    Only reduces items that ARE in stock.
   */
  deductStockForOrderItems(
    orderId: number | string,
    orderRefId: string,
    orderItems: any[],
    staffName: string = 'Staff'
  ): Observable<DeductionResult> {
    const fallbackResult: DeductionResult = {
      order_ref: String(orderRefId || orderId || ''),
      deducted: [],
      skipped: []
    };

    if (!orderItems || !Array.isArray(orderItems) || orderItems.length === 0) {
      return of(fallbackResult);
    }

    const orderItemNames = Array.from(
      new Set(
        orderItems
          .map((i) => (i?.item_name || '').trim())
          .filter((name) => Boolean(name))
      )
    );

    if (orderItemNames.length === 0) {
      return of(fallbackResult);
    }

    return this.getRecipesForMenuItems(orderItemNames).pipe(
      switchMap((recipes) => {
        // Group recipes by lowercase menu_item_name
        const recipeMap = new Map<string, RecipeIngredient[]>();
        recipes.forEach((r) => {
          const key = r.menu_item_name.toLowerCase().trim();
          if (!recipeMap.has(key)) recipeMap.set(key, []);
          recipeMap.get(key)!.push(r);
        });

        // Collect all target stock items to deduct
        const itemsToDeductPayload: { stock_item_name: string; quantity: number }[] = [];

        orderItems.forEach((orderItem) => {
          const rawName = (orderItem?.item_name || '').trim();
          if (!rawName) return;
          const key = rawName.toLowerCase();
          const itemQty = Math.max(1, Number(orderItem.item_quantity) || 1);

          const matchedRecipes = recipeMap.get(key);
          if (matchedRecipes && matchedRecipes.length > 0) {
            // Expand to recipe ingredients
            matchedRecipes.forEach((ing) => {
              itemsToDeductPayload.push({
                stock_item_name: ing.stock_item_name,
                quantity: Number((ing.quantity_required * itemQty).toFixed(3))
              });
            });
          } else {
            // No recipe: pass item directly (stored procedure checks if in kubera_stocks; if not, skips)
            itemsToDeductPayload.push({
              stock_item_name: rawName,
              quantity: itemQty
            });
          }
        });

        if (itemsToDeductPayload.length === 0) {
          return of(fallbackResult);
        }

        // Aggregate identical stock items in the payload
        const aggregatedMap = new Map<string, number>();
        itemsToDeductPayload.forEach((entry) => {
          const name = entry.stock_item_name.trim();
          aggregatedMap.set(name, (aggregatedMap.get(name) || 0) + entry.quantity);
        });

        const finalPayload = Array.from(aggregatedMap.entries()).map(([stock_item_name, quantity]) => ({
          stock_item_name,
          quantity: Number(quantity.toFixed(3))
        }));

        const safePayloadJson = JSON.stringify(finalPayload).replace(/'/g, "''");
        const safeOrderRef = String(orderRefId || orderId || '').replace(/'/g, "''");
        const safeStaff = String(staffName || 'Staff').replace(/'/g, "''");

        const sql = `
          SELECT public.deduct_order_stock_items(
            '${safePayloadJson}'::jsonb,
            '${safeOrderRef}',
            '${safeStaff}',
            CURRENT_DATE
          );
        `;

        return this.postSql(sql).pipe(
          map((res: any) => {
            const rawTuple = res?.result?.[1]?.[0];
            if (rawTuple) {
              try {
                const parsed = typeof rawTuple === 'string' ? JSON.parse(rawTuple) : rawTuple;
                return {
                  order_ref: parsed.order_ref || safeOrderRef,
                  deducted: parsed.deducted || [],
                  skipped: parsed.skipped || []
                } as DeductionResult;
              } catch (e) {
                console.warn('Error parsing deduction response:', e);
              }
            }
            return fallbackResult;
          }),
          catchError((err) => {
            console.error('Deduction SQL execution error (ignored to protect order flow):', err);
            return of(fallbackResult);
          })
        );
      }),
      catchError((err) => {
        console.error('Error in deductStockForOrderItems pipeline:', err);
        return of(fallbackResult);
      })
    );
  }
}
