import { AfterViewInit, Component, ElementRef, OnInit, ViewChild, Renderer2, ChangeDetectorRef, OnDestroy } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Router } from '@angular/router';
import { SharedService } from '../service/shared-service';
import * as menuListJsonData from 'src/app/sampleResponse/menu-list.json';
import * as menuCourseCuisineListJsonData from 'src/app/sampleResponse/cuisine-list.json';
import {
  KUBERA_ACCOUNT_MENU_GRAPHQL_QUERY_API,
  KUBERA_ACCOUNT_MENU_GRAPHQL_KEY,
  UPSTASH_REDIS_REST_URL,
  UPSTASH_REDIS_REST_TOKEN
} from '../common/constanst';
import { firstValueFrom, Observable, Subject } from 'rxjs';

@Component({
  selector: 'app-dmenu',
  templateUrl: './dmenu.component.html',
  styleUrls: ['./dmenu.component.scss']
})
export class DmenuComponent implements OnInit, AfterViewInit, OnDestroy {
  filteredMenuItems: any[] = [];
  activeCuisine: string = 'all';
  activeCategory: string = 'all';
  activeVegFilter: 'all' | 'veg' | 'non-veg' = 'all';
  isLoading: boolean = false;
  showMenu: boolean = true;
  showCourse: boolean = true;
  useRemoteMenuData: boolean = true;
  menuEndpointUrl: string = KUBERA_ACCOUNT_MENU_GRAPHQL_QUERY_API;

  menuListData: any = menuListJsonData;
  menuCourseCuisineList: any = JSON.parse(JSON.stringify(menuCourseCuisineListJsonData));
  menuCourseList: any[] = [];
  menuItemsList: any[] = [];
  filteredMenuCourseList: any[] = [];
  menuList: any[] = [];

  selectedItem: any;
  selectedSize: any;
  originalId: any;
  originalName: any;
  originalCost: any;
  showModal: boolean = false;

  searchTerm: string = '';
  isSearchEnabled: boolean = false;

  @ViewChild('menuContainer') menuContainer!: ElementRef;

  private destroy$ = new Subject<void>();

  constructor(
    private sharedService: SharedService,
    private renderer: Renderer2,
    private el: ElementRef,
    private cdRef: ChangeDetectorRef,
    private http: HttpClient,
    private router: Router
  ) {}

  ngOnInit(): void {
    this.showMenu = true;
    this.showCourse = true;
    this.useRemoteMenuData = true;
    this.populateMenuList();
  }

  ngAfterViewInit(): void {
    this.triggerScrollHintNudge();
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  originalOrder = (a: any, b: any): number => {
    return 0;
  };

  // -----------------------------------------------------------------------------
  // Data Fetching & Upstash Redis Sync
  // -----------------------------------------------------------------------------
  async populateMenuList(): Promise<void> {
    this.isLoading = true;
    if (this.useRemoteMenuData && this.menuEndpointUrl) {
      try {
        const cachedMenu = await this.fetchRedisMenuData();
        if (cachedMenu) {
          this.menuListData = cachedMenu;
          this.processMenuData(this.menuListData);
          this.isLoading = false;
          return;
        }

        const result = await firstValueFrom(this.fetchRemoteMenuData());
        this.menuListData = this.normalizeRemoteMenuData(result);

        this.setRedisMenuData(this.menuListData).catch((err) => {
          console.error('Error caching menu in Redis:', err);
        });

        this.processMenuData(this.menuListData);
      } catch (error: any) {
        console.error('Remote menu fetch failed, falling back to local JSON.', error);
        this.menuListData = menuListJsonData;
        this.processMenuData(this.menuListData);
      } finally {
        this.isLoading = false;
      }
      return;
    }

    this.processMenuData(this.menuListData);
    this.isLoading = false;
  }

  private fetchRemoteMenuData(): Observable<any> {
    const headers = new HttpHeaders({
      'Content-Type': 'application/json',
      'x-hasura-admin-secret': KUBERA_ACCOUNT_MENU_GRAPHQL_KEY
    });
    return this.http.get<any>(this.menuEndpointUrl, { headers });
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
        this.http.post<any>(UPSTASH_REDIS_REST_URL, ['GET', 'menu_data'], { headers })
      );
      if (response && response.result) {
        return JSON.parse(response.result);
      }
    } catch (e) {
      console.error('Failed to fetch menu from Redis:', e);
    }
    return null;
  }

  private async setRedisMenuData(menuData: any): Promise<any> {
    const headers = new HttpHeaders({
      Authorization: `Bearer ${UPSTASH_REDIS_REST_TOKEN}`,
      'Content-Type': 'application/json'
    });
    try {
      await firstValueFrom(
        this.http.post<any>(
          UPSTASH_REDIS_REST_URL,
          ['SET', 'menu_data', JSON.stringify(menuData)],
          { headers }
        )
      );
    } catch (e) {
      console.error('Failed to set menu in Redis:', e);
    }
  }

  private processMenuData(menuData: any): void {
    this.showMenu = true;
    this.showCourse = true;

    setTimeout(() => {
      const loadEvent = new Event('load');
      window.dispatchEvent(loadEvent);
      this.triggerScrollHintNudge();
    }, 20);

    this.menuList = menuData?.menu ?? menuData;
    if (!Array.isArray(this.menuList)) {
      this.menuList = [];
    }

    this.menuCourseList = [];
    this.menuItemsList = [];
    this.filteredMenuCourseList = [];

    this.menuList.forEach((course: any) => {
      const courseType = course?.course?.type;
      const value = {
        type: courseType,
        view: true,
        emj: course?.course?.typemoji,
        class: '.filter-' + courseType
      };

      if (courseType !== 'Add-ons') {
        this.menuCourseList.push(value);
      }

      const items = course?.course?.items || [];
      items.forEach((item: any) => {
        if (!item.available || item.available.toLowerCase() === 'y') {
          const menuItem = { ...item };
          menuItem.class = 'filter-' + courseType;
          menuItem.cuisine = courseType;
          this.menuItemsList.push(menuItem);
        }
      });
    });

    this.filteredMenuItems = [...this.menuItemsList];

    // Remove Add-ons from public digital menu cuisine bar
    if (this.menuCourseCuisineList.cuisines) {
      for (let i = this.menuCourseCuisineList.cuisines.length - 1; i >= 0; i--) {
        if (this.menuCourseCuisineList.cuisines[i].cuisine.type?.includes('Add-ons')) {
          this.menuCourseCuisineList.cuisines.splice(i, 1);
        }
      }
    }

    // Filter out cuisines that have no available items
    if (this.menuCourseCuisineList.cuisines) {
      this.menuCourseCuisineList.cuisines = this.menuCourseCuisineList.cuisines.filter((c: any) => {
        const allowedCourses = c.cuisine.items || [];
        return this.menuItemsList.some((item: any) => allowedCourses.includes(item.cuisine));
      });
    }

    this.activeVegFilter = 'all';
    if (this.menuCourseCuisineList.cuisines && this.menuCourseCuisineList.cuisines.length > 0) {
      this.selectCuisine(this.menuCourseCuisineList.cuisines[0].cuisine.type);
    } else {
      this.activeCuisine = 'all';
      this.activeCategory = 'all';
      this.filteredMenuCourseList = [];
      this.applyFilters();
    }
  }

  // -----------------------------------------------------------------------------
  // Filtering & Search
  // -----------------------------------------------------------------------------
  toggleVegOnly(): void {
    this.activeVegFilter = this.activeVegFilter === 'veg' ? 'all' : 'veg';
    this.applyFilters();
  }

  setVegFilter(filter: 'all' | 'veg' | 'non-veg'): void {
    this.activeVegFilter = filter;
    this.applyFilters();
  }

  onSearchChange(): void {
    this.applyFilters();
  }

  clearSearch(): void {
    this.searchTerm = '';
    this.applyFilters();
  }

  selectCuisine(cuisine: string): void {
    this.activeCuisine = cuisine;

    if (cuisine === 'all') {
      this.activeCategory = 'all';
      this.filteredMenuCourseList = [];
    } else {
      const cuisineItem = this.menuCourseCuisineList.cuisines.find(
        (c: any) => c.cuisine.type === cuisine
      );
      if (cuisineItem) {
        const allowedCourses = cuisineItem.cuisine.items;
        this.filteredMenuCourseList = this.menuCourseList.filter((course: any) =>
          allowedCourses.includes(course.type)
        );
        if (this.filteredMenuCourseList.length > 0) {
          this.activeCategory = this.filteredMenuCourseList[0].type;
        } else {
          this.activeCategory = 'all';
        }
      } else {
        this.filteredMenuCourseList = [];
        this.activeCategory = 'all';
      }
    }
    this.applyFilters();
  }

  selectCategory(category: string): void {
    this.activeCategory = category;
    this.applyFilters();
  }

  applyFilters(): void {
    let items = [...this.menuItemsList];

    if (!this.searchTerm.trim() || this.searchTerm.trim().length < 3) {
      this.isSearchEnabled = false;

      if (this.activeCuisine !== 'all') {
        const cuisineItem = this.menuCourseCuisineList.cuisines.find(
          (c: any) => c.cuisine.type === this.activeCuisine
        );
        if (cuisineItem) {
          const allowedCourses = cuisineItem.cuisine.items;
          if (this.activeCategory !== 'all') {
            items = items.filter((item: any) => item.cuisine === this.activeCategory);
          } else {
            items = items.filter((item: any) => allowedCourses.includes(item.cuisine));
          }
        }
      }
    } else {
      this.isSearchEnabled = true;
      const query = this.searchTerm.toLowerCase().trim();
      items = items.filter(
        (item: any) =>
          item.name?.toLowerCase().includes(query) ||
          (item.desc && item.desc.toLowerCase().includes(query))
      );
    }

    if (this.activeVegFilter === 'veg') {
      items = items.filter((item: any) => {
        const type = (item.type || '').toLowerCase();
        return type === 'v' || type === 'veg';
      });
    } else if (this.activeVegFilter === 'non-veg') {
      items = items.filter((item: any) => {
        const type = (item.type || '').toLowerCase();
        return type === 'nv' || type === 'nonveg' || type === 'non-veg';
      });
    }

    this.filteredMenuItems = items;
  }

  // -----------------------------------------------------------------------------
  // Dotted Peek Animation
  // -----------------------------------------------------------------------------
  triggerScrollHintNudge(): void {
    let attempts = 0;
    const interval = setInterval(() => {
      attempts++;
      const el = document.getElementById('cuisine-filters-v2');
      if (el && el.scrollWidth > el.clientWidth) {
        clearInterval(interval);

        const totalCycles = 2;
        const cycleDuration = 900;
        const totalDuration = totalCycles * cycleDuration;
        const distance = 60;
        const startTime = performance.now();

        const animatePeek = (currentTime: number) => {
          const elapsed = currentTime - startTime;

          if (elapsed < totalDuration) {
            const currentCycleProgress = (elapsed % cycleDuration) / cycleDuration;
            const offset = Math.sin(currentCycleProgress * Math.PI) * distance;
            el.scrollLeft = offset;
            requestAnimationFrame(animatePeek);
          } else {
            el.scrollLeft = 0;
          }
        };

        requestAnimationFrame(animatePeek);
      } else if (attempts > 30) {
        clearInterval(interval);
      }
    }, 150);
  }

  // -----------------------------------------------------------------------------
  // Item Modal (View Only)
  // -----------------------------------------------------------------------------
  openModal(item: any): void {
    this.showModal = true;
    this.selectedItem = { ...item };
    document.body.style.overflow = 'hidden';
    this.openItem(item);

    this.originalId = this.selectedItem.id;
    this.originalName = this.selectedItem.name;
    this.originalCost = this.selectedItem.cost;

    if (item.isSizes && this.selectedItem.sizes?.length) {
      this.selectedSize = this.selectedItem.sizes[0];
      this.selectedItem.cost = this.selectedSize.cost;
      this.selectedItem.id = parseInt(
        this.originalId.toString() + this.selectedSize.id.toString(),
        10
      );
      this.selectedItem.name = this.originalName + ' - ' + this.selectedSize.size;
      this.originalCost = this.selectedSize.cost;
    }

    if (this.selectedItem.list?.length) {
      this.selectedItem.selectedFlavour = '';
    }
  }

  openItem(item: any): void {
    this.selectedItem = {
      ...item,
      selectedFlavour: ''
    };
    this.originalCost = item.cost;
    this.originalName = item.name;
    this.originalId = item.id;
  }

  onFlavourChange(): void {
    this.selectedItem.cost = this.originalCost;
    this.selectedItem.name = this.originalName;
    this.selectedItem.id = this.originalId;

    let totalCost = this.originalCost;

    if (this.selectedItem.selectedFlavour) {
      const flavourName = this.selectedItem.selectedFlavour;
      const flavourPrice = this.selectedItem.list?.[flavourName] || 0;
      totalCost += flavourPrice;
      this.selectedItem.name = this.originalName + ' (' + flavourName + ')';
    }

    this.selectedItem.cost = totalCost;
  }

  selectSize(menuItem: any): void {
    this.selectedSize = menuItem;
    this.selectedItem.cost = menuItem.cost;
    this.selectedItem.id = parseInt(this.originalId.toString() + menuItem.id.toString(), 10);
    this.selectedItem.name = this.originalName + ' - ' + menuItem.size;
  }

  closeModal(): void {
    this.showModal = false;
    document.body.style.overflow = 'auto';
    this.selectedItem = undefined;
  }
}

