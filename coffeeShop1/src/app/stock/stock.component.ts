import { Component, OnInit } from '@angular/core';
import { Router } from '@angular/router';
import { StockService, StockItem, DailyStockLog, StockEntry } from '../service/stock.service';
import { GraphqlService } from '../service/graphql.service';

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
    // 1. Check stock session
    const stockSession = sessionStorage.getItem('stock_user');
    if (stockSession) {
      try {
        const userObj = JSON.parse(atob(stockSession));
        if (userObj && userObj.user_name) {
          this.currentStaffName = userObj.user_name;
          this.loggedIn = true;
          this.loadAllData();
          return;
        }
      } catch (e) {
        sessionStorage.removeItem('stock_user');
      }
    }

    // 2. Check captain session if already logged into Cap
    const capSession = localStorage.getItem('cap_user');
    if (capSession) {
      try {
        const capObj = JSON.parse(atob(capSession));
        if (capObj && capObj.user_name) {
          // Pre-fill username for convenience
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

    // 1. Check Admin Credentials (Username: '4848' or 'admin', Password: '4848')
    if ((user === '4848' || user.toLowerCase() === 'admin') && pass === '4848') {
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
}
