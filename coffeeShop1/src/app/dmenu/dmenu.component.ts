import { AfterViewInit, Component, ElementRef, OnInit, ViewChild, ChangeDetectorRef, OnDestroy } from '@angular/core';
import * as menuCourseCuisineListJsonData from 'src/app/sampleResponse/cuisine-list.json';
import { Subject } from 'rxjs';
import { MenuDataService } from '../service/menu-data.service';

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

  menuListData: any = null;
  menuCourseCuisineList: any = JSON.parse(JSON.stringify(menuCourseCuisineListJsonData));
  private rawCuisineList: any = JSON.parse(JSON.stringify(menuCourseCuisineListJsonData));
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
  private scrollHintTimer: ReturnType<typeof setInterval> | null = null;
  private lastMenuFingerprint: string = '';

  constructor(
    private cdRef: ChangeDetectorRef,
    private menuDataService: MenuDataService
  ) {}

  ngOnInit(): void {
    this.showMenu = true;
    this.showCourse = true;
    this.populateMenuList();
  }

  ngAfterViewInit(): void {
    this.triggerScrollHintNudge();
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
    if (this.scrollHintTimer) {
      clearInterval(this.scrollHintTimer);
      this.scrollHintTimer = null;
    }
    document.body.style.overflow = '';
  }

  originalOrder = (a: any, b: any): number => {
    return 0;
  };

  // -----------------------------------------------------------------------------
  // Data Fetching with Instant Session SWR Cache + MenuDataService
  // -----------------------------------------------------------------------------
  async populateMenuList(): Promise<void> {
    const cached = this.menuDataService.getCachedMenu();
    if (cached) {
      this.menuListData = cached;
      this.lastMenuFingerprint = JSON.stringify(cached);
      this.processMenuData(cached, true);
      this.isLoading = false;

      // Refresh silently in background so menu updates appear without blocking first paint
      this.menuDataService.fetchLiveMenu().then((fresh) => {
        if (!fresh) return;
        const freshFp = JSON.stringify(fresh);
        if (freshFp !== this.lastMenuFingerprint) {
          this.lastMenuFingerprint = freshFp;
          this.menuListData = fresh;
          this.processMenuData(fresh, true);
          this.cdRef.markForCheck();
        }
      }).catch(() => {});
      return;
    }

    this.isLoading = true;
    try {
      const liveMenu = await this.menuDataService.fetchLiveMenu();
      this.menuListData = liveMenu;
      this.lastMenuFingerprint = JSON.stringify(liveMenu || {});
      this.processMenuData(this.menuListData, false);
    } finally {
      this.isLoading = false;
    }
  }

  private processMenuData(menuData: any, preserveSelection: boolean = false): void {
    this.showMenu = true;
    this.showCourse = true;

    const prevCuisine = this.activeCuisine;
    const prevCategory = this.activeCategory;
    const prevVeg = this.activeVegFilter;

    this.menuCourseCuisineList = JSON.parse(JSON.stringify(this.rawCuisineList));

    setTimeout(() => {
      if (!this.destroy$.closed) {
        this.triggerScrollHintNudge();
      }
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

    this.activeVegFilter = preserveSelection ? prevVeg : 'all';
    if (
      preserveSelection &&
      prevCuisine !== 'all' &&
      this.menuCourseCuisineList.cuisines?.some((c: any) => c.cuisine.type === prevCuisine)
    ) {
      this.selectCuisine(prevCuisine);
      if (prevCategory !== 'all' && this.filteredMenuCourseList.some((c: any) => c.type === prevCategory)) {
        this.selectCategory(prevCategory);
      }
    } else if (this.menuCourseCuisineList.cuisines && this.menuCourseCuisineList.cuisines.length > 0) {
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
    if (this.scrollHintTimer) {
      clearInterval(this.scrollHintTimer);
      this.scrollHintTimer = null;
    }
    let attempts = 0;
    this.scrollHintTimer = setInterval(() => {
      attempts++;
      const el = document.getElementById('cuisine-filters-v2');
      if (el && el.scrollWidth > el.clientWidth) {
        if (this.scrollHintTimer) {
          clearInterval(this.scrollHintTimer);
          this.scrollHintTimer = null;
        }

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
        if (this.scrollHintTimer) {
          clearInterval(this.scrollHintTimer);
          this.scrollHintTimer = null;
        }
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

    let totalCost = Number(this.originalCost) || 0;

    if (this.selectedItem.selectedFlavour) {
      const flavourName = this.selectedItem.selectedFlavour;
      const flavourPrice = Number(this.selectedItem.list?.[flavourName]) || 0;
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

