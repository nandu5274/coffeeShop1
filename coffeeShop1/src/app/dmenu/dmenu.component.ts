import { AfterViewInit, Component, ElementRef, OnInit, ViewChild, ChangeDetectorRef, OnDestroy } from '@angular/core';
import * as menuCourseCuisineListJsonData from 'src/app/sampleResponse/cuisine-list.json';
import { Subject } from 'rxjs';
import { MenuDataService } from '../service/menu-data.service';
import {
  MenuCourseGroup,
  MenuDirectorySection,
  buildMenuDirectory,
  filterMenuItemsList,
  formatMenuLabel,
  groupMenuItemsByCourse,
  hasItemCustomizations,
  isVegMenuItem,
  populateDefaultExpandedCourses,
  toggleSingleAccordionSection
} from '../common/menu-view.utils';

@Component({
  selector: 'app-dmenu',
  templateUrl: './dmenu.component.html',
  styleUrls: ['./dmenu.component.scss']
})
export class DmenuComponent implements OnInit, AfterViewInit, OnDestroy {
  filteredMenuItems: any[] = [];
  groupedMenuSections: MenuCourseGroup[] = [];
  menuDirectory: MenuDirectorySection[] = [];
  activeCuisine: string = 'all';
  activeCategory: string = 'all';
  activeVegFilter: 'all' | 'veg' | 'non-veg' = 'all';
  mustTryOnly: boolean = false;
  isLoading: boolean = false;
  isCategorySheetOpen: boolean = false;
  categorySheetSearch: string = '';
  expandedCourses = new Set<string>();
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

  ngAfterViewInit(): void {}

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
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

    // Build cuisine directory for quick mobile navigation sheet
    this.menuDirectory = buildMenuDirectory(
      this.menuCourseCuisineList.cuisines || [],
      this.menuCourseList,
      this.menuItemsList
    );

    this.activeVegFilter = preserveSelection ? prevVeg : 'all';
    if (!preserveSelection) {
      this.mustTryOnly = false;
    }

    if (preserveSelection && prevCuisine === 'all') {
      this.selectCuisine('all');
    } else if (
      preserveSelection &&
      prevCuisine !== 'all' &&
      this.menuCourseCuisineList.cuisines?.some((c: any) => c.cuisine.type === prevCuisine)
    ) {
      this.selectCuisine(prevCuisine);
      if (prevCategory === 'all') {
        this.selectCategory('all');
      } else if (this.filteredMenuCourseList.some((c: any) => c.type === prevCategory)) {
        this.selectCategory(prevCategory);
      }
    } else {
      this.selectCuisine('all');
    }
  }

  private updateBodyScrollLock(): void {
    document.body.style.overflow = this.showModal || this.isCategorySheetOpen ? 'hidden' : '';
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

  toggleMustTry(): void {
    this.mustTryOnly = !this.mustTryOnly;
    this.applyFilters();
  }

  onSearchChange(): void {
    this.applyFilters();
  }

  clearSearch(): void {
    this.searchTerm = '';
    this.applyFilters();
  }

  clearAllFilters(): void {
    this.searchTerm = '';
    this.activeVegFilter = 'all';
    this.mustTryOnly = false;
    this.applyFilters();
  }

  showAllCategoriesAcrossMenu(): void {
    this.searchTerm = '';
    this.selectCuisine('all');
  }

  get isGroupedView(): boolean {
    return (
      this.isSearchEnabled ||
      this.mustTryOnly ||
      this.activeCuisine === 'all' ||
      this.activeCategory === 'all'
    );
  }

  get totalMenuItemsCount(): number {
    return this.menuItemsList?.length || 0;
  }

  get activeSelectionLabel(): string {
    if (this.isSearchEnabled) {
      return 'Search Results';
    }
    if (this.activeCuisine === 'all') {
      return 'All Categories';
    }
    if (this.activeCategory !== 'all' && this.filteredMenuCourseList.length > 1) {
      return `${this.formatCategoryLabel(this.activeCuisine)} · ${this.formatCategoryLabel(this.activeCategory)}`;
    }
    return this.formatCategoryLabel(this.activeCuisine);
  }

  get filteredDirectorySections(): MenuDirectorySection[] {
    const q = (this.categorySheetSearch || '').toLowerCase().trim();
    if (!q) {
      return this.menuDirectory;
    }
    return this.menuDirectory
      .map((sec) => {
        const cuisineMatches = sec.label.toLowerCase().includes(q) || sec.cuisineType.toLowerCase().includes(q);
        if (cuisineMatches) {
          return sec;
        }
        const matchedCats = sec.categories.filter(
          (cat) => cat.label.toLowerCase().includes(q) || cat.courseType.toLowerCase().includes(q)
        );
        if (matchedCats.length === 0) {
          return null;
        }
        return {
          ...sec,
          categories: matchedCats,
          count: matchedCats.reduce((sum, c) => sum + c.count, 0)
        };
      })
      .filter((sec): sec is MenuDirectorySection => sec !== null);
  }

  get areAllSectionsExpanded(): boolean {
    if (this.groupedMenuSections.length === 0) return false;
    return this.groupedMenuSections.every((g) => this.expandedCourses.has(g.courseType));
  }

  formatCategoryLabel(raw: string): string {
    return formatMenuLabel(raw);
  }

  isVeg(item: any): boolean {
    return isVegMenuItem(item);
  }

  hasCustomizations(item: any): boolean {
    return hasItemCustomizations(item);
  }

  getCleanDesc(item: any): string {
    const d = String(item?.desc || '').trim();
    return d && d.toLowerCase() !== 'null' ? d : '';
  }

  getCourseCount(courseType: string): number {
    return (this.menuItemsList || []).filter((item: any) => item?.cuisine === courseType).length;
  }

  getCuisineItemCount(cuisineEntry: any): number {
    const allowed: string[] = cuisineEntry?.cuisine?.items || [];
    return (this.menuItemsList || []).filter((item: any) => allowed.includes(item?.cuisine)).length;
  }

  isCourseExpanded(courseType: string): boolean {
    return this.expandedCourses.has(courseType);
  }

  toggleCourseSection(courseType: string, sectionEl?: HTMLElement): void {
    toggleSingleAccordionSection(this.expandedCourses, courseType, sectionEl);
  }

  expandAllSections(): void {
    this.groupedMenuSections.forEach((g) => this.expandedCourses.add(g.courseType));
  }

  collapseAllSections(): void {
    this.expandedCourses.clear();
  }

  openCategorySheet(): void {
    this.categorySheetSearch = '';
    this.isCategorySheetOpen = true;
    this.updateBodyScrollLock();
  }

  closeCategorySheet(): void {
    this.isCategorySheetOpen = false;
    this.updateBodyScrollLock();
  }

  jumpToCategoryFromSheet(cuisineType: string, courseType: string = 'all'): void {
    this.searchTerm = '';
    if (cuisineType === 'all') {
      this.selectCuisine('all');
    } else {
      this.selectCuisine(cuisineType);
      if (courseType && courseType !== 'all') {
        this.selectCategory(courseType);
      } else if (this.filteredMenuCourseList.length > 1) {
        this.selectCategory('all');
      }
    }
    this.closeCategorySheet();
    setTimeout(() => {
      this.menuContainer?.nativeElement?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  }

  trackByCourseType(_index: number, group: MenuCourseGroup): string {
    return group.courseType;
  }

  trackByItemId(index: number, item: any): any {
    return item?.id ?? `${item?.name}_${index}`;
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
    const res = filterMenuItemsList(this.menuItemsList, {
      searchTerm: this.searchTerm,
      activeCuisine: this.activeCuisine,
      activeCategory: this.activeCategory,
      cuisines: this.menuCourseCuisineList?.cuisines || [],
      activeVegFilter: this.activeVegFilter,
      mustTryOnly: this.mustTryOnly
    });

    this.isSearchEnabled = res.isSearchEnabled;
    this.filteredMenuItems = res.items;
    this.groupedMenuSections = groupMenuItemsByCourse(
      res.items,
      this.menuCourseList,
      this.menuCourseCuisineList?.cuisines || []
    );

    populateDefaultExpandedCourses(
      this.expandedCourses,
      this.groupedMenuSections,
      this.isSearchEnabled || this.mustTryOnly || this.activeCategory !== 'all'
    );
  }

  // -----------------------------------------------------------------------------
  // Item Modal (View Only)
  // -----------------------------------------------------------------------------
  openModal(item: any): void {
    this.showModal = true;
    this.selectedItem = { ...item };
    this.updateBodyScrollLock();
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
    this.selectedItem = undefined;
    this.updateBodyScrollLock();
  }
}

