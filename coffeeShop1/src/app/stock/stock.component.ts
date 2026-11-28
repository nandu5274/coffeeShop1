import { Component, OnInit } from '@angular/core';
import { Router } from '@angular/router';
import { StockService, StockItem, DailyStockLog, StockEntry, RecipeIngredient, MenuItemSummary } from '../service/stock.service';
import { GraphqlService } from '../service/graphql.service';
import { STOCK_ADMIN_USERNAME, STOCK_ADMIN_PASSWORD } from '../common/vault';

@Component({
  selector: 'app-stock',
  templateUrl: './stock.component.html',
  styleUrls: ['./stock.component.scss']
})
export class StockComponent implements OnInit {
  // Authentication State
  loggedIn = false;
  loginUsername = '';
  loginPassword = '';
  loginError = '';
  showLoginPassword = false;
  loginLoading = false;

  // Operational Loading State
  loading = false;
  actionLoading = false;

  // Notification messages
  successMessage = '';
  errorMessage = '';

  // Data lists
  stocks: StockItem[] = [];
  todayLogs: DailyStockLog[] = [];

  // Filter & Search
  searchQuery = '';
  viewMode: 'table' | 'cards' = 'table';

  // KPI Metrics
  totalWarehouseStock = 0;
  totalCounterStock = 0;
  totalConsumedToday = 0;
  totalRefilledToday = 0;
  lowStockItemsCount = 0;

  // Logged-in Staff name
  currentStaffName = 'Staff';

  // --- MODAL STATES ---
  // Refill Modal
  showRefillModal = false;
  selectedStockForRefill: StockItem | null = null;
  refillQuantity: number = 0;
  refillStaffName: string = '';
  refillNotes: string = '';

  // Bulk Inward Modal
  showInwardModal = false;
  selectedStockForInward: StockItem | null = null;
  inwardQuantity: number = 0;
  inwardStaffName: string = '';
  inwardNotes: string = '';

  // Add New Item Modal
  showAddItemModal = false;
  newItem = {
    item_name: '',
    unit: 'pcs',
    warehouse_stock: 0,
    counter_stock: 0,
    reorder_level: 50
  };
  newItemStaffName = '';

  // Confirm Existing Stock Modal
  showConfirmExistingModal = false;

  // Recipe Modal State
  showRecipeModal = false;
  recipes: RecipeIngredient[] = [];
  selectedRecipeMenuItem = '';
  recipeFormIngredients: { stock_item_name: string; quantity_required: number; unit: string }[] = [];
  recipeFilterQuery = '';

  // Menu API Integration
  menuItemsList: MenuItemSummary[] = [];
  menuCategories: string[] = [];
  selectedMenuCategory = 'ALL';
  menuSearchQuery = '';
  menuFilterTab: 'ALL' | 'UNMAPPED' | 'MAPPED' = 'ALL';
  loadingMenu = false;

  constructor(
    public stockService: StockService,
    private graphqlService: GraphqlService,
    private router: Router
  ) {}

  goBackToOrders(): void {
    if (window.history.length > 1) {
      window.history.back();
    } else {
      this.router.navigate(['/counter']);
    }
  }

  ngOnInit(): void {
    this.checkExistingLogin();
  }

  // --------------------------------------------------------------------------
  // Authentication Methods (Waiter / Captain Login & Admin 4848 Bypass)
  // --------------------------------------------------------------------------
  checkExistingLogin(): void {
    // Always require password on page refresh / load
    this.loggedIn = false;
    this.loginPassword = '';
    sessionStorage.removeItem('stock_user');

    // Pre-fill username if available from previous login or captain session for convenience
    const savedStaff = localStorage.getItem('kubera_staff_name');
    if (savedStaff) {
      this.loginUsername = savedStaff;
      return;
    }

    const capSession = localStorage.getItem('cap_user');
    if (capSession) {
      try {
        const capObj = JSON.parse(atob(capSession));
        if (capObj && capObj.user_name) {
          this.loginUsername = capObj.user_name;
        }
      } catch (e) {}
    }
  }

  toggleLoginPassword(): void {
    this.showLoginPassword = !this.showLoginPassword;
  }

  handleLogin(): void {
    this.loginError = '';
    const user = this.loginUsername.trim();
    const pass = this.loginPassword.trim();

    if (!user || !pass) {
      this.loginError = 'Please enter both username and password.';
      return;
    }

    // 1. Check Admin Credentials (Username: '4848' or 'admin', Password from vault)
    if ((user === STOCK_ADMIN_PASSWORD || user.toLowerCase() === STOCK_ADMIN_USERNAME.toLowerCase()) && pass === STOCK_ADMIN_PASSWORD) {
      this.authenticateUser('Admin');
      return;
    }

    // 2. Check Waiter / Captain Login via kubera_employee_login table
    this.loginLoading = true;
    this.graphqlService.getEmployeeLoginDetailsByUserName(user).subscribe({
      next: (result: any) => {
        this.loginLoading = false;
        const employee = result?.data?.kubera_employee_login?.[0];

        if (employee) {
          const dbPassword = this.decodeDbPassword(employee.password);
          if (dbPassword === pass) {
            const staffName = employee.user_name || user;
            this.authenticateUser(staffName);
          } else {
            this.loginError = 'Invalid username or password. Please check your credentials.';
          }
        } else {
          this.loginError = 'Invalid username or password. Please check your credentials.';
        }
      },
      error: (err: any) => {
        this.loginLoading = false;
        console.error('Login query error:', err);
        this.loginError = 'Connection error during authentication. Please retry.';
      }
    });
  }

  private decodeDbPassword(encoded: string): string {
    if (!encoded) return '';
    try {
      return JSON.parse(atob(encoded));
    } catch {
      try {
        return atob(encoded);
      } catch {
        return encoded;
      }
    }
  }

  private authenticateUser(userName: string): void {
    this.loggedIn = true;
    this.currentStaffName = userName;
    this.loginPassword = '';
    this.loginError = '';

    const sessionPayload = {
      user_name: userName,
      login_time: new Date().toISOString()
    };
    sessionStorage.setItem('stock_user', btoa(JSON.stringify(sessionPayload)));
    localStorage.setItem('kubera_staff_name', userName);

    this.showToast(`Welcome, ${userName}! Logged into Stock Management.`);
    this.loadAllData();
  }

  logout(): void {
    sessionStorage.removeItem('stock_user');
    this.loggedIn = false;
    this.loginPassword = '';
    this.loginError = '';
    this.showToast('You have signed out of Stock Management.');
  }

  // --------------------------------------------------------------------------
  // Data Loading & Computing
  // --------------------------------------------------------------------------
  loadAllData(): void {
    if (!this.loggedIn) return;
    this.loading = true;
    this.errorMessage = '';

    this.stockService.getStocks().subscribe({
      next: (stockList) => {
        this.stocks = stockList;
        this.computeKpis();
        this.loadDailyLogs();
      },
      error: (err) => {
        console.error('Failed to load stocks:', err);
        this.errorMessage = 'Could not load inventory data. Please try again.';
        this.loading = false;
      }
    });
  }

  loadDailyLogs(): void {
    const today = this.stockService.getTodayDateString();
    this.stockService.getDailyLogs(today).subscribe({
      next: (logs) => {
        this.todayLogs = logs;
        this.computeKpis();
        this.loading = false;
      },
      error: (err) => {
        console.error('Failed to load daily logs:', err);
        this.loading = false;
      }
    });
  }

  computeKpis(): void {
    this.totalWarehouseStock = this.stocks.reduce((acc, s) => acc + (s.warehouse_stock || 0), 0);
    this.totalCounterStock = this.stocks.reduce((acc, s) => acc + (s.counter_stock || 0), 0);
    this.totalConsumedToday = this.todayLogs.reduce((acc, l) => acc + (l.sold_quantity || 0), 0);
    this.totalRefilledToday = this.todayLogs.reduce((acc, l) => acc + (l.transferred_in || 0), 0);

    this.lowStockItemsCount = this.stocks.filter((s) => {
      return (s.counter_stock <= s.reorder_level * 0.2) || (s.warehouse_stock <= s.reorder_level);
    }).length;
  }

  get filteredStocks(): StockItem[] {
    if (!this.searchQuery.trim()) {
      return this.stocks;
    }
    const q = this.searchQuery.toLowerCase();
    return this.stocks.filter(
      (s) => s.item_name.toLowerCase().includes(q) || s.unit.toLowerCase().includes(q)
    );
  }

  getTodayLogForItem(itemName: string): DailyStockLog | undefined {
    return this.todayLogs.find(
      (l) => l.item_name.toLowerCase().trim() === itemName.toLowerCase().trim()
    );
  }

  // --- REFILL MODAL ACTIONS ---
  openRefillModal(stock: StockItem): void {
    this.selectedStockForRefill = stock;
    this.refillQuantity = 0;
    this.refillStaffName = this.currentStaffName;
    this.refillNotes = `Refilled to fridge for ${stock.item_name}`;
    this.showRefillModal = true;
  }

  closeRefillModal(): void {
    this.showRefillModal = false;
    this.selectedStockForRefill = null;
  }

  submitRefill(): void {
    if (!this.selectedStockForRefill) return;
    if (this.refillQuantity <= 0) {
      alert('Please enter a valid refill quantity greater than 0.');
      return;
    }
    if (this.refillQuantity > this.selectedStockForRefill.warehouse_stock) {
      alert(`Cannot transfer ${this.refillQuantity}. Only ${this.selectedStockForRefill.warehouse_stock} available in warehouse!`);
      return;
    }

    this.actionLoading = true;
    localStorage.setItem('kubera_staff_name', this.refillStaffName || 'Staff');

    this.stockService.refillCounterFromWarehouse(
      this.selectedStockForRefill.item_name,
      this.refillQuantity,
      this.refillStaffName || this.currentStaffName || 'Staff',
      this.selectedStockForRefill.counter_stock,
      this.refillNotes
    ).subscribe({
      next: () => {
        this.actionLoading = false;
        this.closeRefillModal();
        this.showToast(`Transferred ${this.refillQuantity} ${this.selectedStockForRefill?.unit} to fridge successfully!`);
        this.loadAllData();
      },
      error: (err) => {
        this.actionLoading = false;
        console.error('Refill error:', err);
        alert('Failed to execute refill: ' + (err.message || 'Server error'));
      }
    });
  }

  // --- BULK INWARD MODAL ACTIONS ---
  openInwardModal(stock: StockItem): void {
    this.selectedStockForInward = stock;
    this.inwardQuantity = 0;
    this.inwardStaffName = this.currentStaffName;
    this.inwardNotes = `Vendor bulk inward for ${stock.item_name}`;
    this.showInwardModal = true;
  }

  closeInwardModal(): void {
    this.showInwardModal = false;
    this.selectedStockForInward = null;
  }

  submitInward(): void {
    if (!this.selectedStockForInward) return;
    if (this.inwardQuantity <= 0) {
      alert('Please enter a valid inward quantity.');
      return;
    }

    this.actionLoading = true;
    localStorage.setItem('kubera_staff_name', this.inwardStaffName || 'Manager');

    this.stockService.addWarehouseStock(
      this.selectedStockForInward.item_name,
      this.inwardQuantity,
      this.inwardStaffName || this.currentStaffName || 'Manager',
      this.inwardNotes
    ).subscribe({
      next: () => {
        this.actionLoading = false;
        this.closeInwardModal();
        this.showToast(`Added ${this.inwardQuantity} ${this.selectedStockForInward?.unit} to warehouse stock!`);
        this.loadAllData();
      },
      error: (err) => {
        this.actionLoading = false;
        console.error('Inward error:', err);
        alert('Failed to add bulk stock: ' + (err.message || 'Server error'));
      }
    });
  }

  // --- ADD NEW ITEM MODAL ---
  openAddItemModal(): void {
    this.newItem = {
      item_name: '',
      unit: 'pcs',
      warehouse_stock: 0,
      counter_stock: 0,
      reorder_level: 50
    };
    this.newItemStaffName = this.currentStaffName;
    this.showAddItemModal = true;
  }

  closeAddItemModal(): void {
    this.showAddItemModal = false;
  }

  submitNewItem(): void {
    if (!this.newItem.item_name.trim()) {
      alert('Item name is required.');
      return;
    }

    this.actionLoading = true;
    this.stockService.addNewStockItem(this.newItem, this.newItemStaffName || this.currentStaffName || 'Staff').subscribe({
      next: () => {
        this.actionLoading = false;
        this.closeAddItemModal();
        this.showToast(`Item "${this.newItem.item_name}" registered to inventory!`);
        this.loadAllData();
      },
      error: (err) => {
        this.actionLoading = false;
        console.error('Add item error:', err);
        alert('Failed to add item: ' + (err.message || 'Server error'));
      }
    });
  }

  // --- PROCEED WITH EXISTING STOCK MODAL ---
  openConfirmExistingModal(): void {
    if (this.stocks.length === 0) {
      alert('No stocks found to confirm.');
      return;
    }
    this.showConfirmExistingModal = true;
  }

  closeConfirmExistingModal(): void {
    this.showConfirmExistingModal = false;
  }

  submitConfirmExistingStock(): void {
    this.actionLoading = true;
    this.stockService.proceedWithExistingStock(this.stocks, this.currentStaffName).subscribe({
      next: () => {
        this.actionLoading = false;
        this.closeConfirmExistingModal();
        this.showToast('Today’s opening stock confirmed successfully!');
        this.loadAllData();
      },
      error: (err) => {
        this.actionLoading = false;
        console.error('Confirmation error:', err);
        alert('Failed to confirm stock: ' + (err.message || 'Server error'));
      }
    });
  }

  showToast(msg: string): void {
    this.successMessage = msg;
    setTimeout(() => {
      if (this.successMessage === msg) {
        this.successMessage = '';
      }
    }, 4500);
  }

  // ------------------------------------------------------------------------------
  // Recipe Management
  // ------------------------------------------------------------------------------

  openRecipeModal(): void {
    this.showRecipeModal = true;
    this.selectedRecipeMenuItem = '';
    this.recipeFormIngredients = [];
    this.loadRecipes();
    this.loadMenuItems();
  }

  closeRecipeModal(): void {
    this.showRecipeModal = false;
    this.selectedRecipeMenuItem = '';
    this.recipeFormIngredients = [];
  }

  loadMenuItems(): void {
    this.loadingMenu = true;
    this.stockService.getMenuItems().subscribe({
      next: (items) => {
        this.loadingMenu = false;
        this.menuItemsList = items || [];
        const cats = new Set<string>();
        this.menuItemsList.forEach((it) => {
          if (it.category) cats.add(it.category);
        });
        this.menuCategories = Array.from(cats).sort();
      },
      error: (err) => {
        this.loadingMenu = false;
        console.warn('Could not load menu catalog:', err);
      }
    });
  }

  isItemMapped(menuItemName: string): boolean {
    if (!menuItemName) return false;
    const target = menuItemName.trim().toLowerCase();
    return this.recipes.some(r => (r.menu_item_name || '').trim().toLowerCase() === target);
  }

  getMappedIngredientCount(menuItemName: string): number {
    if (!menuItemName) return 0;
    const target = menuItemName.trim().toLowerCase();
    return this.recipes.filter(r => (r.menu_item_name || '').trim().toLowerCase() === target).length;
  }

  getFilteredMenuCatalog(): MenuItemSummary[] {
    return this.menuItemsList.filter((item) => {
      // Category filter
      if (this.selectedMenuCategory !== 'ALL' && item.category !== this.selectedMenuCategory) {
        return false;
      }

      // Tab filter (ALL / UNMAPPED / MAPPED)
      const mapped = this.isItemMapped(item.name);
      if (this.menuFilterTab === 'UNMAPPED' && mapped) return false;
      if (this.menuFilterTab === 'MAPPED' && !mapped) return false;

      // Search term
      if (this.menuSearchQuery.trim()) {
        const q = this.menuSearchQuery.trim().toLowerCase();
        const matchName = item.name.toLowerCase().includes(q);
        const matchCat = (item.category || '').toLowerCase().includes(q);
        if (!matchName && !matchCat) return false;
      }

      return true;
    });
  }

  getMappedDishesCount(): number {
    const mappedNames = new Set(this.recipes.map(r => (r.menu_item_name || '').trim().toLowerCase()));
    return this.menuItemsList.filter(item => mappedNames.has(item.name.trim().toLowerCase())).length;
  }

  getUnmappedDishesCount(): number {
    const mappedNames = new Set(this.recipes.map(r => (r.menu_item_name || '').trim().toLowerCase()));
    return this.menuItemsList.filter(item => !mappedNames.has(item.name.trim().toLowerCase())).length;
  }

  selectDishFromMenu(dishName: string): void {
    this.startNewRecipe(dishName);
    setTimeout(() => {
      const editorEl = document.getElementById('recipeEditorPanel');
      if (editorEl) {
        editorEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }, 50);
  }

  loadRecipes(): void {
    this.stockService.getRecipeIngredients().subscribe({
      next: (data) => {
        this.recipes = data || [];
      },
      error: (err) => {
        console.warn('Could not load recipes:', err);
      }
    });
  }

  getGroupedRecipes(): { menuItemName: string; ingredients: RecipeIngredient[] }[] {
    const groups = new Map<string, RecipeIngredient[]>();
    this.recipes.forEach((r) => {
      if (!groups.has(r.menu_item_name)) groups.set(r.menu_item_name, []);
      groups.get(r.menu_item_name)!.push(r);
    });
    const result = Array.from(groups.entries()).map(([menuItemName, ingredients]) => ({
      menuItemName,
      ingredients
    }));
    if (!this.recipeFilterQuery.trim()) return result;
    const q = this.recipeFilterQuery.toLowerCase();
    return result.filter(g => g.menuItemName.toLowerCase().includes(q) || g.ingredients.some(i => i.stock_item_name.toLowerCase().includes(q)));
  }

  startNewRecipe(menuItemName: string = ''): void {
    this.selectedRecipeMenuItem = menuItemName;
    const existing = this.recipes.filter(r => r.menu_item_name.toLowerCase() === menuItemName.toLowerCase());
    if (existing.length > 0) {
      this.recipeFormIngredients = existing.map(r => ({
        stock_item_name: r.stock_item_name,
        quantity_required: r.quantity_required,
        unit: r.unit
      }));
    } else {
      const defaultStock = this.stocks[0];
      this.recipeFormIngredients = [{
        stock_item_name: defaultStock ? defaultStock.item_name : '',
        quantity_required: 1,
        unit: defaultStock ? defaultStock.unit : 'pcs'
      }];
    }
  }

  addRecipeIngredientRow(): void {
    const defaultStock = this.stocks[0];
    this.recipeFormIngredients.push({
      stock_item_name: defaultStock ? defaultStock.item_name : '',
      quantity_required: 1,
      unit: defaultStock ? defaultStock.unit : 'pcs'
    });
  }

  removeRecipeIngredientRow(index: number): void {
    this.recipeFormIngredients.splice(index, 1);
  }

  onRecipeStockChange(ing: any): void {
    const found = this.stocks.find(s => s.item_name === ing.stock_item_name);
    if (found) {
      ing.unit = found.unit;
    }
  }

  saveRecipe(): void {
    if (!this.selectedRecipeMenuItem.trim()) {
      alert('Please enter or select a Menu Item name.');
      return;
    }
    const validIngredients = this.recipeFormIngredients.filter(i => i.stock_item_name && i.quantity_required > 0);
    this.actionLoading = true;
    this.stockService.saveRecipeIngredients(this.selectedRecipeMenuItem, validIngredients).subscribe({
      next: () => {
        this.actionLoading = false;
        this.showToast(`Recipe for "${this.selectedRecipeMenuItem}" saved successfully!`);
        this.selectedRecipeMenuItem = '';
        this.recipeFormIngredients = [];
        this.loadRecipes();
      },
      error: (err) => {
        this.actionLoading = false;
        alert('Failed to save recipe: ' + (err?.message || 'Server error'));
      }
    });
  }

  deleteRecipe(menuItemName: string): void {
    if (!confirm(`Delete all recipe ingredients for "${menuItemName}"?`)) return;
    this.actionLoading = true;
    this.stockService.deleteRecipeForMenuItem(menuItemName).subscribe({
      next: () => {
        this.actionLoading = false;
        this.showToast(`Recipe for "${menuItemName}" deleted.`);
        this.loadRecipes();
      },
      error: (err) => {
        this.actionLoading = false;
        alert('Failed to delete recipe: ' + (err?.message || 'Server error'));
      }
    });
  }
}
