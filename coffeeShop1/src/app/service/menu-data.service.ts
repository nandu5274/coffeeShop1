import { Injectable } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import {
  KUBERA_ACCOUNT_MENU_GRAPHQL_KEY,
  KUBERA_ACCOUNT_MENU_GRAPHQL_QUERY_API,
  UPSTASH_REDIS_REST_TOKEN,
  UPSTASH_REDIS_REST_URL
} from '../common/constanst';

const MENU_SESSION_CACHE_KEY = 'kubera_menu_cache_v1';

@Injectable({
  providedIn: 'root'
})
export class MenuDataService {
  private memoryCache: any = null;
  private inflightPromise: Promise<any> | null = null;

  constructor(private http: HttpClient) {}

  /** Returns cached menu immediately if available in memory or sessionStorage. */
  getCachedMenu(): any | null {
    if (this.memoryCache) {
      return this.memoryCache;
    }
    try {
      const raw = sessionStorage.getItem(MENU_SESSION_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && (Array.isArray(parsed.menu) || Array.isArray(parsed))) {
          this.memoryCache = parsed;
          return parsed;
        }
      }
    } catch {
      // ignore corrupted session entry
    }
    return null;
  }

  /** Fetches live menu from Redis -> Hasura -> dynamic local JSON fallback. */
  async fetchLiveMenu(): Promise<any> {
    if (this.inflightPromise) {
      return this.inflightPromise;
    }

    this.inflightPromise = (async () => {
      try {
        const cachedRedis = await this.fetchRedisMenuData();
        if (cachedRedis) {
          this.saveSessionCache(cachedRedis);
          return cachedRedis;
        }

        const headers = new HttpHeaders({
          'Content-Type': 'application/json',
          'x-hasura-admin-secret': KUBERA_ACCOUNT_MENU_GRAPHQL_KEY
        });
        const result = await firstValueFrom(
          this.http.get<any>(KUBERA_ACCOUNT_MENU_GRAPHQL_QUERY_API, { headers }).pipe(timeout(6000))
        );
        const normalized = this.normalizeRemoteMenuData(result);
        this.saveSessionCache(normalized);
        this.setRedisMenuData(normalized).catch(() => {});
        return normalized;
      } catch (error) {
        console.warn('Remote menu fetch failed, loading fallback menu JSON.', error);
        const existing = this.getCachedMenu();
        if (existing) {
          return existing;
        }
        const fallbackMod: any = await import('../sampleResponse/menu-list.json');
        return fallbackMod.default || fallbackMod;
      } finally {
        this.inflightPromise = null;
      }
    })();

    return this.inflightPromise;
  }

  private saveSessionCache(data: any): void {
    if (!data) {
      return;
    }
    this.memoryCache = data;
    try {
      sessionStorage.setItem(MENU_SESSION_CACHE_KEY, JSON.stringify(data));
    } catch {
      // ignore storage quota errors
    }
  }

  private normalizeRemoteMenuData(response: any): any {
    if (Array.isArray(response?.menu_json_mv) && response.menu_json_mv.length > 0) {
      return response.menu_json_mv[0]?.menu_json ?? response;
    }
    return response?.menu ? response : response?.data ? response.data : response;
  }

  private async fetchRedisMenuData(): Promise<any> {
    const headers = new HttpHeaders({
      Authorization: `Bearer ${UPSTASH_REDIS_REST_TOKEN}`,
      'Content-Type': 'application/json'
    });
    try {
      const response = await firstValueFrom(
        this.http
          .post<any>(UPSTASH_REDIS_REST_URL, ['GET', 'menu_data'], { headers })
          .pipe(timeout(4500))
      );
      if (response && response.result) {
        return JSON.parse(response.result);
      }
    } catch (e) {
      console.warn('Redis menu lookup skipped/failed:', e);
    }
    return null;
  }

  private async setRedisMenuData(menuData: any): Promise<void> {
    const headers = new HttpHeaders({
      Authorization: `Bearer ${UPSTASH_REDIS_REST_TOKEN}`,
      'Content-Type': 'application/json'
    });
    try {
      await firstValueFrom(
        this.http
          .post<any>(UPSTASH_REDIS_REST_URL, ['SET', 'menu_data', JSON.stringify(menuData)], { headers })
          .pipe(timeout(4500))
      );
    } catch {
      // non-fatal cache write failure
    }
  }
}
