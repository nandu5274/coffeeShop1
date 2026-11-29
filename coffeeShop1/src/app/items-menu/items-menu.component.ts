import { AfterViewInit, Component, ElementRef, OnDestroy, OnInit, ViewChild, ChangeDetectorRef } from '@angular/core';
import { Router } from '@angular/router';
import { CartItemDto } from '../dtos/CartItemDto';
import { SharedService } from '../service/shared-service';
import * as menuCourseCuisineListJsonData from 'src/app/sampleResponse/cuisine-list.json';
import { CustomerService } from '../service/customer.service';
import { MenuDataService } from '../service/menu-data.service';
import { SELF_ORDERING_ENABLED } from '../common/constanst';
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
import { Subject, takeUntil } from 'rxjs';


@Component({
  selector: 'app-items-menu',
  templateUrl: './items-menu.component.html',
  styleUrls: ['./items-menu.component.scss']
})
export class ItemsMenuComponent implements AfterViewInit, OnInit, OnDestroy {
  filteredMenuItems: any = [];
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
  private menuFlagBound: boolean = false;
  private lastMenuFingerprint: string = '';

  constructor(private sharedService: SharedService,
    private customerService: CustomerService, private el: ElementRef, private cdRef: ChangeDetectorRef,
    private router: Router, private menuDataService: MenuDataService) { }
  showMenu: any = false
  showCourse: any = false
  showFirstTimeDemo: boolean = false;
  demoStep: number = 1;
  showChefSplPopup: boolean = false;
  chefSplItems: any[] = [];

  ngOnInit(): void {
    const urlParams = new URLSearchParams(window.location.search);
    const tableParam = urlParams.get('table') || urlParams.get('table_no');
    const placeParam = urlParams.get('tablePlace') || urlParams.get('table_place');
    const isCapParam = urlParams.get('isCap') || urlParams.get('cap');
    const customerNumParam = urlParams.get('customer_number');
    const customerNameParam = urlParams.get('tableCustomerName');

    if (isCapParam === 'true') {
      sessionStorage.setItem('isCap', 'true');
      sessionStorage.removeItem('order_mode');
      if (tableParam) sessionStorage.setItem('table', tableParam);
      if (placeParam) sessionStorage.setItem('tablePlace', placeParam);
      if (customerNumParam) sessionStorage.setItem('customer_number', customerNumParam);
      if (customerNameParam) sessionStorage.setItem('tableCustomerName', customerNameParam);
      sessionStorage.setItem('tableSet', '1');
      this.sharedService.setShowMenuFlag(true);
      this.showMenu = true;
      this.showCourse = true;
    } else if (sessionStorage.getItem('tableSet') === '1') {
      this.sharedService.setShowMenuFlag(true);
      this.showMenu = true;
      this.showCourse = true;
    }

    this.populateMenuList();
    this.sharedService.getIsLoginFlag().pipe(takeUntil(this.destroy$)).subscribe((data) => {
      this.is_login = sessionStorage.getItem('is_login');
      if (data) {
        this.getLoyalPoints();
      }
    });
  }

  checkFirstTimeUserDemo() {
    this.isCap = sessionStorage.getItem('isCap');
    if (this.isCap === 'true' || this.isCap === true) {
      this.showFirstTimeDemo = false;
      return;
    }
    if (sessionStorage.getItem('hasSeenMenuDemo') === 'true') {
      this.showFirstTimeDemo = false;
      return;
    }
    if (this.showChefSplPopup) {
      return;
    }
    this.tableNumber = sessionStorage.getItem('table');
    this.tablePlace = sessionStorage.getItem('tablePlace');
    this.showFirstTimeDemo = true;
    this.demoStep = 1;
  }

  openChefSplPopup(isAuto: boolean = true) {
    if (!this.sharedService.getShowMenuFlagData()) {
      return;
    }
    if (isAuto && sessionStorage.getItem('hasSeenChefSplPopup') === 'true') {
      this.checkFirstTimeUserDemo();
      return;
    }
    this.chefSplItems = this.menuItemsList.filter(
      (item: any) => item.cuisine === 'ChefSPL'
    );
    if (this.chefSplItems.length === 0) {
      if (isAuto) {
        this.checkFirstTimeUserDemo();
      }
      return;
    }
    this.showFirstTimeDemo = false;
    this.showChefSplPopup = true;
    this.updateBodyScrollLock();
  }

  dismissChefSplPopup() {
    this.showChefSplPopup = false;
    sessionStorage.setItem('hasSeenChefSplPopup', 'true');
    this.updateBodyScrollLock();
    this.checkFirstTimeUserDemo();
  }

  openDemo() {
    this.demoStep = 1;
    this.showFirstTimeDemo = true;
    this.updateBodyScrollLock();
  }

  get demoTotalSteps(): number {
    return this.isSelfOrderMode ? 3 : 2;
  }

  get demoStepIndexes(): number[] {
    return Array.from({ length: this.demoTotalSteps }, (_, i) => i + 1);
  }

  /** Swipe-categories tip step index (1 when not self-order, 2 when self-order). */
  get demoSwipeStep(): number {
    return this.isSelfOrderMode ? 2 : 1;
  }

  /** Tap-category tip step index. */
  get demoTapStep(): number {
    return this.isSelfOrderMode ? 3 : 2;
  }

  nextDemoStep() {
    if (this.demoStep < this.demoTotalSteps) {
      this.demoStep++;
    } else {
      this.dismissDemo();
    }
  }

  dismissDemo() {
    this.showFirstTimeDemo = false;
    sessionStorage.setItem('hasSeenMenuDemo', 'true');
    this.updateBodyScrollLock();
  }
  public loadScript(url: string) {
    let node = document.createElement('script');
    node.src = url;
    node.type = 'text/javascript';
    document.getElementsByTagName('head')[0].appendChild(node);
  }



  menuListData: any = null;
  menuCourseCuisineList: any = JSON.parse(JSON.stringify(menuCourseCuisineListJsonData));
  private rawCuisineList: any = JSON.parse(JSON.stringify(menuCourseCuisineListJsonData));
  menuCourseList: any = [];
  menuItemsList: any = [];
  filteredMenuCourseList: any = [];
  menuList: any;
  OriginaldMenuItems: any;
  cartItemDto: CartItemDto = new CartItemDto;
  selectedItem: any;
  quantity: number = 1;
  isCap: any;
  tableNumber: any
  tableCustomerName: any
  tablePlace: any;
  selectedSize: any;
  section: boolean = true;
  loyalty_point: any;
  is_login: any;

  get isSelfOrderMode(): boolean {
    return sessionStorage.getItem('order_mode') === 'self' && SELF_ORDERING_ENABLED;
  }

  get canAddToCart(): boolean {
    const mode = sessionStorage.getItem('order_mode');
    if (this.isCap === 'true' || this.isCap === true || mode === 'delivery') {
      return true;
    }
    return mode === 'self' && SELF_ORDERING_ENABLED;
  }

  get selfOrderTableLabel(): string {
    return `${this.tablePlace || ''} ${this.tableNumber || ''}`.trim();
  }

  ngAfterViewInit() {
    this.isCap = sessionStorage.getItem('isCap');
    this.tableNumber = sessionStorage.getItem('table');
    this.tablePlace = sessionStorage.getItem('tablePlace');
    this.is_login = sessionStorage.getItem('is_login');
    const customerName = sessionStorage.getItem('tableCustomerName');
    this.tableCustomerName =
      customerName && customerName !== 'undefined' && customerName !== 'null'
        ? customerName
        : '';

    if (!this.isCap && this.is_login) {
      this.getLoyalPoints();
    }
  }

  goToCap(): void {
    if (window.opener && !window.opener.closed) {
      window.close();
    } else {
      this.router.navigate(['/cap']);
    }
  }

  handleCustomEvent(_event: Event): void {
    window.removeEventListener('customEvent', this.handleCustomEvent);
  }
  private destroy$ = new Subject<void>();
  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
    window.removeEventListener('customEvent', this.handleCustomEvent);
    document.body.style.overflow = '';
  }

  private updateBodyScrollLock(): void {
    const anyOpen = Boolean(
      this.showModal ||
      this.isCategorySheetOpen ||
      this.showChefSplPopup ||
      this.showFirstTimeDemo ||
      this.showPointCheckerModal
    );
    document.body.style.overflow = anyOpen ? 'hidden' : '';
  }

  showModal = false;
  originalId: any;
  originalName: any
  originalCost: any
  // openModal(item: any) {

  //   this.showModal = true;
  //   this.selectedItem = { ...item };
  //   this.quantity = 1;
  //   document.body.style.overflow = 'hidden';

  //   if (item.isSizes) {
  //     this.selectedSize = this.selectedItem.sizes[0];
  //     this.selectedItem.cost = this.selectedItem.sizes[0].cost;
  //     const originalId = this.selectedItem.id
  //     const originalName = this.selectedItem.name;
  //     const originalCost = this.selectedItem.cost;
  //     this.originalId = originalId
  //     this.originalName = originalName
  //     this.originalCost = originalCost
  //     this.selectedItem.id = parseInt(this.selectedItem.id.toString() + this.selectedItem.sizes[0].id.toString(), 10)
  //     this.selectedItem.name = this.selectedItem.name + " - " + this.selectedItem.sizes[0].size
  //   }

  // }

openModal(item: any) {

  this.showModal = true;
  this.selectedItem = { ...item };
  this.quantity = 1;
  this.updateBodyScrollLock();
  this.openItem(item);

  // Store original values
  this.originalId = this.selectedItem.id;
  this.originalName = this.selectedItem.name;
  this.originalCost = this.selectedItem.cost;

  /* ===== SIZE LOGIC ===== */
  if (item.isSizes && this.selectedItem.sizes?.length) {

    this.selectedSize = this.selectedItem.sizes[0];

    this.selectedItem.cost = this.selectedSize.cost;

    this.selectedItem.id = parseInt(
      this.originalId.toString() + this.selectedSize.id.toString(),
      10
    );

    this.selectedItem.name =
      this.originalName + " - " + this.selectedSize.size;

    this.originalCost = this.selectedSize.cost;
  }

  /* ===== FLAVOUR DEFAULT ===== */
  if (this.selectedItem.list?.length) {
    this.selectedItem.selectedFlavour = '';
  }

}
openItem(item: any) {

   
this.selectedItem = {
    ...item,
    selectedFlavour: ''   // MUST be empty string
  };

  this.originalCost = item.cost;
  this.originalName = item.name;
  this.originalId = item.id;
  }
originalOrder = (a: any, b: any): number => {
    return 0;
  };


onFlavourChange() {

  // Reset base values
  this.selectedItem.cost = this.originalCost;
  this.selectedItem.name = this.originalName;
  this.selectedItem.id = this.originalId;

  let totalCost = Number(this.originalCost) || 0;

  // Apply flavour price
  if (this.selectedItem.selectedFlavour) {

    const flavourName = this.selectedItem.selectedFlavour;

    const flavourPrice =
      Number(this.selectedItem.list?.[flavourName]) || 0;

    totalCost += flavourPrice;

    this.selectedItem.name =
      this.originalName + " (" + flavourName + ")";

    // Unique ID for cart
    const timestamp = Date.now();
    this.selectedItem.id = parseInt(
      this.originalId.toString() + timestamp.toString(),
      10
    );
  }

  this.selectedItem.cost = totalCost;
}
  selectSize(menuItem: any) {
    this.selectedSize = menuItem;
    this.selectedItem.cost = menuItem.cost;
    this.selectedItem.id = parseInt(this.originalId.toString() + menuItem.id.toString(), 10)
    this.selectedItem.name = this.originalName + " - " + menuItem.size
  }
  closeModal() {
    this.showModal = false;
    this.selectedItem = undefined;
    this.updateBodyScrollLock();
  }

  getLoyalPoints() {
    let customer_details = JSON.parse(sessionStorage.getItem("customer_Details")!);
    this.customerService.getCustomerPointByName(customer_details.customer_detail.name).subscribe(

      (result: any) => {


        if (result.data.kubera_profile_customer_points.length > 0) {
          this.loyalty_point = result.data.kubera_profile_customer_points[0].available_points
        }

      },
      (error: any) => {

        this.loyalty_point = "error"
      })
  }

  increment() {
    this.quantity++;
  }

  decrement() {
    if (this.quantity > 1) {
      this.quantity--;
    }
  }

  async populateMenuList() {
    const cached = this.menuDataService.getCachedMenu();
    if (cached) {
      this.menuListData = cached;
      this.lastMenuFingerprint = JSON.stringify(cached);
      this.processMenuData(cached, true);
      this.isLoading = false;

      this.menuDataService.fetchLiveMenu().then((fresh) => {
        if (!fresh) return;
        const fp = JSON.stringify(fresh);
        if (fp !== this.lastMenuFingerprint) {
          this.lastMenuFingerprint = fp;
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
    const prevCuisine = this.activeCuisine;
    const prevCategory = this.activeCategory;
    const prevVeg = this.activeVegFilter;

    this.menuCourseCuisineList = JSON.parse(JSON.stringify(this.rawCuisineList));

    setTimeout(() => {
      const isTableSet = sessionStorage.getItem('tableSet') === '1' || sessionStorage.getItem('isCap') === 'true';
      this.showMenu = isTableSet || this.sharedService.getShowMenuFlagData();
      this.showCourse = isTableSet || this.sharedService.getShowMenuFlagData();

      if (!this.menuFlagBound) {
        this.menuFlagBound = true;
        this.sharedService.getShowMenuFlagDataObservable()
          .pipe(takeUntil(this.destroy$))
          .subscribe((data) => {
            this.showMenu = data;
            this.showCourse = data;
          });
      }
    });

    setTimeout(() => {
      if (!this.destroy$.closed) {
        this.openChefSplPopup();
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

      let value = {
        type: course.course.type,
        view: true,
        emj: course.course.typemoji,
        class: ".filter-" + course.course.type,

      };
      if (value.type == 'Add-ons') {
        this.isCap = sessionStorage.getItem('isCap');
        if (this.isCap) {
          this.menuCourseList?.push(value)

        }

      } else {

        this.menuCourseList?.push(value)

      }
      if (value.type == 'Add-ons') {
        this.isCap = sessionStorage.getItem('isCap');
        if (this.isCap) {
         let menuItems = course.course.items
          menuItems.forEach((item: any) => {
            if (!item.available || item.available.toLowerCase() === 'y') {
              let menuItem = item;
              menuItem.class = "filter-" + course.course.type
              menuItem.cuisine = course.course.type;
              this.menuItemsList.push(menuItem);
            }
          })

        }
      }
      else {

        let menuItems = course.course.items
        menuItems.forEach((item: any) => {
          if (!item.available || item.available.toLowerCase() === 'y') {
            let menuItem = item;
            menuItem.class = "filter-" + course.course.type
            menuItem.cuisine = course.course.type;
            this.menuItemsList.push(menuItem);
          }
        })


      }
    


    });
    

    this.filteredMenuItems = [...this.menuItemsList];
    this.OriginaldMenuItems = [...this.menuCourseList];
    if (!this.isCap) {
      if (this.menuCourseCuisineList.cuisines) {
        for (let i = this.menuCourseCuisineList.cuisines.length - 1; i >= 0; i--) {

          if (this.menuCourseCuisineList.cuisines[i].cuisine.type?.includes("Add-ons")) {
            this.menuCourseCuisineList.cuisines.splice(i, 1); // Remove the item
          }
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

    // Preserve previous filters on silent SWR refresh, otherwise open on first cuisine cleanly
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

  sendDataToParent(quantity: any) {

    const cartdata = this.selectedItem
    this.cartItemDto = cartdata
    this.cartItemDto.quantity = quantity
    this.sharedService.setItemToCartData(this.cartItemDto!);

    this.closeModal();

  }

  activeVegFiltered() {
    return this.activeVegFilter;
  }

  toggleVegOnly() {
    this.activeVegFilter = this.activeVegFilter === 'veg' ? 'all' : 'veg';
    this.applyFilters();
  }

  setVegFilter(filter: 'all' | 'veg' | 'non-veg') {
    this.activeVegFilter = filter;
    this.applyFilters();
  }

  toggleMustTry(): void {
    this.mustTryOnly = !this.mustTryOnly;
    this.applyFilters();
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
    const allowed = new Set<string>([courseType]);
    return (this.menuItemsList || []).filter((item: any) => allowed.has(item?.cuisine)).length;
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
    setTimeout(() => this.scrollToMenuContainer(), 60);
  }

  showAllCategoriesAcrossMenu(): void {
    this.searchTerm = '';
    this.selectCuisine('all');
  }

  clearAllFilters(): void {
    this.searchTerm = '';
    this.activeVegFilter = 'all';
    this.mustTryOnly = false;
    this.applyFilters();
  }

  trackByCourseType(_index: number, group: MenuCourseGroup): string {
    return group.courseType;
  }

  trackByItemId(index: number, item: any): any {
    return item?.id ?? `${item?.name}_${index}`;
  }

  applyFilters() {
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

  selectCuisine(cuisine: string) {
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
        // Filter menu courses to show only sub-categories belonging to this cuisine
        this.filteredMenuCourseList = this.menuCourseList.filter((course: any) =>
          allowedCourses.includes(course.type)
        );
        // If multiple sub-categories exist, default to the first one cleanly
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

  selectCategory(category: string) {
    this.activeCategory = category;
    this.applyFilters();
  }

  @ViewChild('menuContainer') menuContainer!: ElementRef;

  scrollToMenuContainer() {
    if (this.menuContainer) {
      this.menuContainer.nativeElement.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  scrollToElementById(): void {
    this.scrollToMenuContainer();
  }

  showPointCheckerModal: any = false;
  pointsChecker() {
    this.showPointCheckerModal = true;
    this.updateBodyScrollLock();
  }

  closePointCheckerModal() {
    this.showPointCheckerModal = false;
    this.updateBodyScrollLock();
  }

  searchTerm: string = '';

  onSearchChange(): void {
    this.applyFilters();
  }

  forceRerender() {
    this.el.nativeElement.dispatchEvent(new Event('rerender'));
  }

  isSearchEnabled: boolean = false;

  clearSearch(): void {
    this.searchTerm = '';
    this.applyFilters();
  }

  reloadComponent(): void {
    this.cdRef.detectChanges();
  }
}
