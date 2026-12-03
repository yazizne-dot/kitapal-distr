import { CommonModule, DatePipe, PercentPipe } from '@angular/common';
import { Component, HostListener, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
// xlsx import removed — накладная is now generated as HTML (Form З-2)
import { type Product } from './price-products';
import { undiscountedPrice } from './core/utils/order-pricing';
import { filterOrderHistory, orderMonthKey } from './core/utils/order-history';
import { KztPipe } from './kzt.pipe';
import { AuthService, loginToEmail } from './core/services/auth.service';
import { ProductService } from './core/services/product.service';
import { DistributorService, periodLabel } from './core/services/distributor.service';
import { OrderService, decideStatus } from './core/services/order.service';
import { PaymentService } from './core/services/payment.service';
import { MonthlyDebtService } from './core/services/monthly-debt.service';
import { MessageService } from './core/services/message.service';
import { NotificationService } from './core/services/notification.service';
import { AccountService } from './core/services/account.service';
import { AnalyticsComponent } from './analytics/analytics.component';

type Role = 'admin' | 'manager' | 'distributor';
type OrderStatus = 'draft' | 'pending' | 'confirmed' | 'shipped' | 'delivered' | 'cancelled';
type OrderItemSort = 'name' | 'qty' | 'amount';
type ProfileTab = 'password' | 'notifications' | 'language';

type AppNotif = {
  id: number;
  type: 'danger' | 'warning' | 'success' | 'info';
  title: string;
  body: string;
  date: string;
  distributorId?: number;
};

type Distributor = {
  id: number;
  company: string;
  city: string;
  manager: string;
  target: number;
  achieved: number;
  discount: number;
  creditLimit: number;
  debt: number;
  historicalGoalPaid?: number;
  openingDebt?: number;
  phone: string;
};

type Order = {
  id: string;
  uuid?: string; // Supabase orders.id (PK) — used for service calls; id holds order_code for display
  distributorId: number;
  items: OrderItem[];
  status: OrderStatus;
  amount: number;
  createdAt: string;
  history: OrderHistory[];
};

type OrderItem = {
  discountBasePrice?: number;
  id?: number; // order_items.id — used for item edit/remove service calls
  productId: number;
  name: string;
  barcode: string;
  publisher: string;
  qty: number;
  unitPrice: number;
  discount: number;
  amount: number;
};

type OrderHistory = {
  date: string;
  status: OrderStatus;
  text: string;
};

type Payment = {
  id: number;
  distributorId: number;
  amount: number;
  date: string;
  note: string;
};

type DistMessage = {
  id: number;
  distributorId: number;
  from: string;
  text: string;
  date: string;
};

type UserAccount = {
  id: string;
  name: string;
  login: string;
  password: string;
  role: Role;
  distributorId?: number;
};

// User accounts are now real Supabase Auth users, managed via the admin-users Edge Function.

const distributors: Distributor[] = [
  { id: 1,  company: 'Paidaly',          city: 'Астана',    manager: 'Маржан', target: 42000000, achieved: 4726848,  discount: 0.45, creditLimit: 8000000,  debt: 8050087,  phone: '' },
  { id: 2,  company: 'Руханият',         city: 'Ақтау',     manager: 'Маржан', target: 18000000, achieved: 2572777,  discount: 0.40, creditLimit: 3000000,  debt: 3585136,  phone: '' },
  { id: 3,  company: 'Ақтау франшиза',   city: 'Ақтау',     manager: 'Маржан', target: 15000000, achieved: 1255682,  discount: 0.40, creditLimit: 3000000,  debt: 3741159,  phone: '' },
  { id: 4,  company: 'Aidyn Kitap',      city: 'Қызылорда', manager: 'Маржан', target: 12000000, achieved: 545037,   discount: 0.40, creditLimit: 2000000,  debt: 1761489,  phone: '' },
  { id: 5,  company: 'Kitapal Oral',     city: 'Орал',      manager: 'Маржан', target: 27000000, achieved: 1915963,  discount: 0.43, creditLimit: 4500000,  debt: 1915963,  phone: '' },
  { id: 6,  company: 'Закария',          city: 'Павлодар',  manager: 'Маржан', target: 14000000, achieved: 886814,   discount: 0.38, creditLimit: 14000000, debt: 523769,   phone: '' },
  { id: 7,  company: 'Байгелов',         city: 'Тараз',     manager: 'Маржан', target: 9000000,  achieved: 702806,   discount: 0.37, creditLimit: 2000000,  debt: 2455954,  phone: '' },
  { id: 8,  company: 'ЖасКО',            city: 'Тараз',     manager: 'Маржан', target: 10000000, achieved: 759006,   discount: 0.40, creditLimit: 2000000,  debt: 2083129,  phone: '' },
  { id: 9,  company: 'Олжабаев',         city: 'Шымкент',   manager: 'Маржан', target: 42000000, achieved: 1668679,  discount: 0.45, creditLimit: 15000000, debt: 1668679,  phone: '' },
  { id: 10, company: 'Нұртас',  city: 'Алматы',    manager: 'Маржан', target: 40000000, achieved: 2831901,  discount: 0.45, creditLimit: 8000000,  debt: 2831901,  phone: '' },
  { id: 11, company: 'Рахманов',         city: 'Барахолка', manager: 'Маржан', target: 25000000, achieved: 2307519,  discount: 0.45, creditLimit: 10000000, debt: 7065200,  phone: '' },
];

const orders: Order[] = [
  {
    id: 'KP-AST-2605-0001', distributorId: 1,
    items: [
      { productId: 1, name: '100 вопросов о вечной жизни', barcode: '9786018112188', publisher: 'Самға',  qty: 400,  unitPrice: 908,  discount: 0.40, amount: 363200 },
      { productId: 2, name: '100 хадис',                   barcode: '9786017271152', publisher: 'Букмейд', qty: 1500, unitPrice: 231,  discount: 0.40, amount: 346500 },
      { productId: 5, name: '365 күн, 365 оқиға, 365 діни сөз', barcode: '9786018107887', publisher: 'Самға', qty: 200, unitPrice: 2264, discount: 0.40, amount: 452800 },
    ],
    status: 'delivered', amount: 1162500, createdAt: '2026-05-05',
    history: [
      { date: '2026-05-05', status: 'pending',   text: 'Дистрибьютор тапсырыс жіберді' },
      { date: '2026-05-06', status: 'confirmed', text: 'Менеджер растады' },
      { date: '2026-05-07', status: 'shipped',   text: 'Қоймадан жіберілді' },
      { date: '2026-05-12', status: 'delivered', text: 'Дистрибьютор алды' },
    ]
  },
  {
    id: 'KP-AKT-2605-0001', distributorId: 2,
    items: [
      { productId: 1, name: '100 вопросов о вечной жизни', barcode: '9786018112188', publisher: 'Самға',  qty: 300,  unitPrice: 908,  discount: 0.40, amount: 272400 },
      { productId: 2, name: '100 хадис',                   barcode: '9786017271152', publisher: 'Букмейд', qty: 800,  unitPrice: 231,  discount: 0.40, amount: 184800 },
      { productId: 5, name: '365 күн, 365 оқиға, 365 діни сөз', barcode: '9786018107887', publisher: 'Самға', qty: 150, unitPrice: 2264, discount: 0.40, amount: 339600 },
    ],
    status: 'delivered', amount: 796800, createdAt: '2026-05-06',
    history: [
      { date: '2026-05-06', status: 'pending',   text: 'Дистрибьютор тапсырыс жіберді' },
      { date: '2026-05-07', status: 'confirmed', text: 'Менеджер растады' },
      { date: '2026-05-08', status: 'shipped',   text: 'Қоймадан жіберілді' },
      { date: '2026-05-13', status: 'delivered', text: 'Дистрибьютор алды' },
    ]
  },
  {
    id: 'KP-AKT-2605-0002', distributorId: 3,
    items: [
      { productId: 1, name: '100 вопросов о вечной жизни', barcode: '9786018112188', publisher: 'Самға',  qty: 250, unitPrice: 908,  discount: 0.40, amount: 227000 },
      { productId: 4, name: '30 күн дұға, салауат',        barcode: '9786017495329', publisher: 'Таным',   qty: 500, unitPrice: 198,  discount: 0.40, amount: 99000  },
      { productId: 5, name: '365 күн, 365 оқиға, 365 діни сөз', barcode: '9786018107887', publisher: 'Самға', qty: 50,  unitPrice: 2264, discount: 0.40, amount: 113200 },
    ],
    status: 'delivered', amount: 439200, createdAt: '2026-05-08',
    history: [
      { date: '2026-05-08', status: 'pending',   text: 'Дистрибьютор тапсырыс жіберді' },
      { date: '2026-05-09', status: 'confirmed', text: 'Менеджер растады' },
      { date: '2026-05-10', status: 'shipped',   text: 'Қоймадан жіберілді' },
      { date: '2026-05-14', status: 'delivered', text: 'Дистрибьютор алды' },
    ]
  },
  {
    id: 'KP-KYZ-2605-0001', distributorId: 4,
    items: [
      { productId: 1, name: '100 вопросов о вечной жизни', barcode: '9786018112188', publisher: 'Самға',  qty: 150, unitPrice: 908,  discount: 0.40, amount: 136200 },
      { productId: 2, name: '100 хадис',                   barcode: '9786017271152', publisher: 'Букмейд', qty: 400, unitPrice: 231,  discount: 0.40, amount: 92400  },
      { productId: 5, name: '365 күн, 365 оқиға, 365 діни сөз', barcode: '9786018107887', publisher: 'Самға', qty: 30,  unitPrice: 2264, discount: 0.40, amount: 67920  },
    ],
    status: 'delivered', amount: 296520, createdAt: '2026-05-10',
    history: [
      { date: '2026-05-10', status: 'pending',   text: 'Дистрибьютор тапсырыс жіберді' },
      { date: '2026-05-11', status: 'confirmed', text: 'Менеджер растады' },
      { date: '2026-05-12', status: 'shipped',   text: 'Қоймадан жіберілді' },
      { date: '2026-05-16', status: 'delivered', text: 'Дистрибьютор алды' },
    ]
  },
  {
    id: 'KP-ORL-2605-0001', distributorId: 5,
    items: [
      { productId: 1, name: '100 вопросов о вечной жизни', barcode: '9786018112188', publisher: 'Самға',  qty: 350, unitPrice: 908,  discount: 0.40, amount: 317800 },
      { productId: 2, name: '100 хадис',                   barcode: '9786017271152', publisher: 'Букмейд', qty: 900, unitPrice: 231,  discount: 0.40, amount: 207900 },
      { productId: 5, name: '365 күн, 365 оқиға, 365 діни сөз', barcode: '9786018107887', publisher: 'Самға', qty: 120, unitPrice: 2264, discount: 0.40, amount: 271680 },
    ],
    status: 'delivered', amount: 797380, createdAt: '2026-05-05',
    history: [
      { date: '2026-05-05', status: 'pending',   text: 'Дистрибьютор тапсырыс жіберді' },
      { date: '2026-05-06', status: 'confirmed', text: 'Менеджер растады' },
      { date: '2026-05-07', status: 'shipped',   text: 'Қоймадан жіберілді' },
      { date: '2026-05-11', status: 'delivered', text: 'Дистрибьютор алды' },
    ]
  },
  {
    id: 'KP-PAV-2605-0001', distributorId: 6,
    items: [
      { productId: 1, name: '100 вопросов о вечной жизни', barcode: '9786018112188', publisher: 'Самға',  qty: 200, unitPrice: 908,  discount: 0.40, amount: 181600 },
      { productId: 2, name: '100 хадис',                   barcode: '9786017271152', publisher: 'Букмейд', qty: 500, unitPrice: 231,  discount: 0.40, amount: 115500 },
      { productId: 5, name: '365 күн, 365 оқиға, 365 діни сөз', barcode: '9786018107887', publisher: 'Самға', qty: 60,  unitPrice: 2264, discount: 0.40, amount: 135840 },
    ],
    status: 'delivered', amount: 432940, createdAt: '2026-05-12',
    history: [
      { date: '2026-05-12', status: 'pending',   text: 'Дистрибьютор тапсырыс жіберді' },
      { date: '2026-05-13', status: 'confirmed', text: 'Менеджер растады' },
      { date: '2026-05-14', status: 'shipped',   text: 'Қоймадан жіберілді' },
      { date: '2026-05-18', status: 'delivered', text: 'Дистрибьютор алды' },
    ]
  },
  {
    id: 'KP-TAR-2605-0001', distributorId: 7,
    items: [
      { productId: 1, name: '100 вопросов о вечной жизни', barcode: '9786018112188', publisher: 'Самға',  qty: 150, unitPrice: 908,  discount: 0.40, amount: 136200 },
      { productId: 2, name: '100 хадис',                   barcode: '9786017271152', publisher: 'Букмейд', qty: 400, unitPrice: 231,  discount: 0.40, amount: 92400  },
      { productId: 5, name: '365 күн, 365 оқиға, 365 діни сөз', barcode: '9786018107887', publisher: 'Самға', qty: 40,  unitPrice: 2264, discount: 0.40, amount: 90560  },
    ],
    status: 'delivered', amount: 319160, createdAt: '2026-05-09',
    history: [
      { date: '2026-05-09', status: 'pending',   text: 'Дистрибьютор тапсырыс жіберді' },
      { date: '2026-05-10', status: 'confirmed', text: 'Менеджер растады' },
      { date: '2026-05-11', status: 'shipped',   text: 'Қоймадан жіберілді' },
      { date: '2026-05-15', status: 'delivered', text: 'Дистрибьютор алды' },
    ]
  },
  {
    id: 'KP-TAR-2605-0002', distributorId: 8,
    items: [
      { productId: 1, name: '100 вопросов о вечной жизни', barcode: '9786018112188', publisher: 'Самға',  qty: 180, unitPrice: 908,  discount: 0.40, amount: 163440 },
      { productId: 2, name: '100 хадис',                   barcode: '9786017271152', publisher: 'Букмейд', qty: 350, unitPrice: 231,  discount: 0.40, amount: 80850  },
      { productId: 5, name: '365 күн, 365 оқиға, 365 діни сөз', barcode: '9786018107887', publisher: 'Самға', qty: 35,  unitPrice: 2264, discount: 0.40, amount: 79240  },
    ],
    status: 'delivered', amount: 323530, createdAt: '2026-05-11',
    history: [
      { date: '2026-05-11', status: 'pending',   text: 'Дистрибьютор тапсырыс жіберді' },
      { date: '2026-05-12', status: 'confirmed', text: 'Менеджер растады' },
      { date: '2026-05-13', status: 'shipped',   text: 'Қоймадан жіберілді' },
      { date: '2026-05-17', status: 'delivered', text: 'Дистрибьютор алды' },
    ]
  },
  {
    id: 'KP-SHY-2605-0001', distributorId: 9,
    items: [
      { productId: 1, name: '100 вопросов о вечной жизни', barcode: '9786018112188', publisher: 'Самға',  qty: 300, unitPrice: 908,  discount: 0.40, amount: 272400 },
      { productId: 2, name: '100 хадис',                   barcode: '9786017271152', publisher: 'Букмейд', qty: 800, unitPrice: 231,  discount: 0.40, amount: 184800 },
      { productId: 5, name: '365 күн, 365 оқиға, 365 діни сөз', barcode: '9786018107887', publisher: 'Самға', qty: 130, unitPrice: 2264, discount: 0.40, amount: 294320 },
    ],
    status: 'delivered', amount: 751520, createdAt: '2026-05-04',
    history: [
      { date: '2026-05-04', status: 'pending',   text: 'Дистрибьютор тапсырыс жіберді' },
      { date: '2026-05-05', status: 'confirmed', text: 'Менеджер растады' },
      { date: '2026-05-06', status: 'shipped',   text: 'Қоймадан жіберілді' },
      { date: '2026-05-10', status: 'delivered', text: 'Дистрибьютор алды' },
    ]
  },
  {
    id: 'KP-ALA-2605-0001', distributorId: 10,
    items: [
      { productId: 1, name: '100 вопросов о вечной жизни', barcode: '9786018112188', publisher: 'Самға',  qty: 380,  unitPrice: 908,  discount: 0.40, amount: 345040 },
      { productId: 2, name: '100 хадис',                   barcode: '9786017271152', publisher: 'Букмейд', qty: 1000, unitPrice: 231,  discount: 0.40, amount: 231000 },
      { productId: 5, name: '365 күн, 365 оқиға, 365 діни сөз', barcode: '9786018107887', publisher: 'Самға', qty: 160, unitPrice: 2264, discount: 0.40, amount: 362240 },
    ],
    status: 'delivered', amount: 938280, createdAt: '2026-05-07',
    history: [
      { date: '2026-05-07', status: 'pending',   text: 'Дистрибьютор тапсырыс жіберді' },
      { date: '2026-05-08', status: 'confirmed', text: 'Менеджер растады' },
      { date: '2026-05-09', status: 'shipped',   text: 'Қоймадан жіберілді' },
      { date: '2026-05-13', status: 'delivered', text: 'Дистрибьютор алды' },
    ]
  },
  {
    id: 'KP-BAR-2605-0001', distributorId: 11,
    items: [
      { productId: 1, name: '100 вопросов о вечной жизни', barcode: '9786018112188', publisher: 'Самға',  qty: 280, unitPrice: 908,  discount: 0.40, amount: 254240 },
      { productId: 2, name: '100 хадис',                   barcode: '9786017271152', publisher: 'Букмейд', qty: 700, unitPrice: 231,  discount: 0.40, amount: 161700 },
      { productId: 5, name: '365 күн, 365 оқиға, 365 діни сөз', barcode: '9786018107887', publisher: 'Самға', qty: 100, unitPrice: 2264, discount: 0.40, amount: 226400 },
    ],
    status: 'delivered', amount: 642340, createdAt: '2026-05-06',
    history: [
      { date: '2026-05-06', status: 'pending',   text: 'Дистрибьютор тапсырыс жіберді' },
      { date: '2026-05-07', status: 'confirmed', text: 'Менеджер растады' },
      { date: '2026-05-08', status: 'shipped',   text: 'Қоймадан жіберілді' },
      { date: '2026-05-12', status: 'delivered', text: 'Дистрибьютор алды' },
    ]
  },
  // ─── Маусым 2026 — жаңа тапсырыстар (менеджер тексеруі қажет) ───
  {
    id: 'KP-ORL-2606-0012', distributorId: 5,
    items: [
      { productId: 1, name: '100 вопросов о вечной жизни', barcode: '9786018112188', publisher: 'Самға',   qty: 200, unitPrice: 908,  discount: 0.40, amount: 181600 },
      { productId: 2, name: '100 хадис',                   barcode: '9786017271152', publisher: 'Букмейд', qty: 300, unitPrice: 231,  discount: 0.40, amount: 69300  },
      { productId: 3, name: 'Аналар мен апалар',           barcode: '9786010018426', publisher: 'Дайк',    qty: 150, unitPrice: 1155, discount: 0.40, amount: 173250 },
    ],
    status: 'pending', amount: 424150, createdAt: '2026-06-10',
    history: [
      { date: '2026-06-10', status: 'pending', text: 'Дистрибьютор тапсырыс жіберді' },
    ]
  },
  {
    id: 'KP-AST-2606-0013', distributorId: 1,
    items: [
      { productId: 5, name: '365 күн, 365 оқиға, 365 діни сөз', barcode: '9786018107887', publisher: 'Самға', qty: 120, unitPrice: 2264, discount: 0.40, amount: 271680 },
      { productId: 4, name: 'Бала тілі — ана сүті',              barcode: '9786010017978', publisher: 'Дайк',  qty: 80,  unitPrice: 1155, discount: 0.40, amount: 92400  },
    ],
    status: 'draft', amount: 364080, createdAt: '2026-06-12',
    history: [
      { date: '2026-06-12', status: 'draft', text: 'Лимиттен асқандықтан черновик болып сақталды' },
    ]
  },
  {
    id: 'KP-SHY-2606-0014', distributorId: 2,
    items: [
      { productId: 6, name: 'Асқар таулар аясында', barcode: '9786010001169', publisher: 'Аруна', qty: 500, unitPrice: 462, discount: 0.40, amount: 231000 },
    ],
    status: 'pending', amount: 231000, createdAt: '2026-06-13',
    history: [
      { date: '2026-06-13', status: 'pending', text: 'Дистрибьютор тапсырыс жіберді' },
    ]
  },
];

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, FormsModule, KztPipe, DatePipe, PercentPipe, AnalyticsComponent],
  templateUrl: './app.component.html',
  styleUrl: './app.component.css'
})
export class AppComponent implements OnInit, OnDestroy {
  private readonly cityCodeMap: Record<string, string> = {
    'Астана': 'AST', 'Шымкент': 'SHY', 'Ақтау': 'AKT',
    'Қызылорда': 'KYZ', 'Тараз': 'TAR', 'Жезқазған': 'JEZ',
    'Павлодар': 'PAV', 'Орал': 'ORL', 'Барахолка': 'BAR',
    'Алматы': 'ALA', 'Атырау': 'ATR',
  };

  signedIn = signal(false);
  role = signal<Role>('admin');
  currentUser = signal<UserAccount | null>(null);
  activeScreen = signal('overview');
  readonly monthlyDebtService = inject(MonthlyDebtService);
  debtCurrentMonth = orderMonthKey(new Date().toISOString());
  readonly debtMonth = signal(this.debtCurrentMonth);
  readonly editingOpeningDebtId = signal<number | null>(null);
  readonly openingDebtSaving = signal(false);
  openingDebtInput: string | number | null = '';
  openingDebtError = '';
  private openingDebtOriginal = 0;
  private openingDebtMonth = '';
  readonly debtRows = computed(() => {
    const visible = new Map(this.visibleDistributors().map(d => [d.id, d]));
    return this.monthlyDebtService.rows().flatMap(row => {
      const d = visible.get(row.distributor_id);
      return d ? [{ ...d, debt: row.debt, openingDebt: row.opening_debt, paid: row.paid, creditLimit: row.credit_limit }] : [];
    }).sort((a, b) => a.company.localeCompare(b.company, 'kk'));
  });
  readonly historicalMonthlyPaymentRows = computed(() => {
    const visible = new Map(this.visibleDistributors().map(d => [d.id, d]));
    return this.monthlyDebtService.historicalPayments().flatMap(payment => {
      const distributor = visible.get(payment.distributor_id);
      return distributor ? [{ ...payment, company: distributor.company, city: distributor.city }] : [];
    }).sort((a, b) => a.company.localeCompare(b.company, 'kk'));
  });
  readonly monthlyTotalDebt = computed(() => this.debtRows().reduce((sum, d) => sum + d.debt, 0));
  readonly monthlyTotalPaid = computed(() => this.debtRows().reduce((sum, d) => sum + d.paid, 0));

  async changeDebtMonth(month: string): Promise<void> {
    if (this.openingDebtSaving()) return;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month > this.debtCurrentMonth) return;
    this.debtMonth.set(month);
    this.editingOpeningDebtId.set(null);
    this.openingDebtError = '';
    await this.monthlyDebtService.load(month);
  }

  startEditOpeningDebt(distributor: Distributor): void {
    if (!['admin', 'manager'].includes(this.role()) || this.debtMonth() !== this.debtCurrentMonth || this.openingDebtSaving()) return;
    this.openingDebtOriginal = distributor.openingDebt ?? 0;
    this.openingDebtMonth = this.debtMonth();
    this.openingDebtInput = String(this.openingDebtOriginal);
    this.openingDebtError = '';
    this.editingOpeningDebtId.set(distributor.id);
  }

  async saveOpeningDebt(): Promise<void> {
    const id = this.editingOpeningDebtId();
    if (id === null || !['admin', 'manager'].includes(this.role()) || this.openingDebtSaving() ||
        this.debtMonth() !== this.debtCurrentMonth || this.openingDebtMonth !== this.debtMonth()) return;
    const amount = Number(this.openingDebtInput);
    if (!String(this.openingDebtInput ?? '').trim() || !Number.isFinite(amount) || Math.abs(amount) > 999999999999.99) {
      this.openingDebtError = 'Қарыз сомасын дұрыс енгізіңіз.';
      return;
    }
    this.openingDebtSaving.set(true);
    this.openingDebtError = '';
    try {
      const error = await this.monthlyDebtService.setOpeningDebt(id, this.openingDebtMonth, amount, this.openingDebtOriginal);
      if (error) { this.openingDebtError = error; return; }
      this.editingOpeningDebtId.set(null);
      await this.reloadAll();
    } finally {
      this.openingDebtSaving.set(false);
    }
  }
  selectedDistributorId = signal(1);
  productQuery = signal('');
  selectedCategory = signal('Барлығы');
  priceQuantities = signal<Record<number, number>>({});
  selectedOrderId = signal('KP-AST-2605-0001');
  orderItemSort = signal<OrderItemSort>('name');
  priceViewMode = signal<'list' | 'grid'>('grid');
  priceDisplayCount = signal(8);
  addItemModal = signal(false);
  addItemQuery = signal('');
  shipModal = signal(false);
  orderEditDraft = signal<Order | null>(null);
  orderEditSaving = signal(false);
  orderEditError = signal('');
  showLoginPassword = signal(false);
  mobileMenuOpen = signal(false);

  // Profile panel
  profileOpen = signal(false);
  profileTab = signal<ProfileTab>('password');
  notificationsEnabled = signal(true);
  selectedLanguage = signal<'kz' | 'ru' | 'en'>('kz');
  currentPwd = '';
  newPwd = '';
  confirmPwd = '';
  pwdMsg = '';
  pwdMsgType: 'error' | 'success' = 'error';

  // Distributor detail view
  distributorDetailId = signal<number | null>(null);
  detailActiveMonth = signal<string>('all'); // 'all' | '2026-01' | '2026-07' etc.
  // Separate request state keeps the distributor card independent of the debts screen.
  readonly detailMonthlyDebtService = new MonthlyDebtService();

  // Discount editing (admin only)
  editingDiscountDistId = signal<number | null>(null);
  editDiscountStr = '';

  // Target editing (admin only)
  editingTargetDistId = signal<number | null>(null);
  editTargetStr = '';
  editHistoricalGoalPaid: number | null = 0;
  readonly targetSaving = signal(false);
  targetSaveError = '';
  private editingTargetPeriod = '';

  // Payment recording
  paymentModalOpen = signal(false);
  paymentDistId = signal<number | null>(null);
  paymentSaving = signal(false);
  paymentAmountStr = '';
  paymentNoteStr = '';
  paymentDateStr = this.todayDateKey();

  // Price editing
  editingProductId = signal<number | null>(null);
  creatingProduct = signal(false);
  productSaving = signal(false);
  productError = '';
  editProdName = '';
  editProdPublisher = '';
  editProdBarcode = '';
  editProdCategory = '';
  editProdBasePrice = 0;
  editProdPackSize: number | null = null;
  editProdDiscountPercent: number | null = null;
  editCoverFile: File | null = null;
  editCoverPreview = '';
  editCoverChanged = false;

  private resetCoverPreview(url = ''): void {
    if (this.editCoverPreview.startsWith('blob:')) URL.revokeObjectURL(this.editCoverPreview);
    this.editCoverPreview = url;
    this.editCoverFile = null;
    this.editCoverChanged = false;
  }

  selectProductCover(event: Event): void {
    if (this.productSaving() || !['admin', 'manager'].includes(this.role())) return;
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png'].includes(file.type) || file.size > 5 * 1024 * 1024) {
      this.productError = 'JPG немесе PNG суретін таңдаңыз (5 МБ дейін).';
      return;
    }
    this.resetCoverPreview(URL.createObjectURL(file));
    this.editCoverFile = file;
    this.editCoverChanged = true;
    this.productError = '';
  }

  removeProductCover(): void {
    if (this.productSaving()) return;
    this.resetCoverPreview();
    this.editCoverChanged = true;
  }

  // Column visibility for admin price table
  hiddenColumns = signal<string[]>([]);

  addItemProductId = 1;
  addItemQty = 1;
  shipDate = '2026-06-11';
  trackingNumber = '';
  shipNotes = '';

  email = 'admin';
  password = '';
  rememberMe = false;
  loginError = '';
  orderQty = 10;
  orderProductId = 1;

  accounts = signal<UserAccount[]>([]);
  accountModal = signal(false);
  editingAccountId: string | null = null;
  accountError = '';
  newAccName = '';
  newAccLogin = '';
  newAccPassword = '';
  newAccRole: Role = 'distributor';
  newAccDistributorId = 1;

  distributorModal = signal(false);
  distributorSaving = signal(false);
  distributorDeleting = signal(false);
  distributorDeleteError = signal('');
  distributorDeleteErrorId = signal<number | null>(null);
  orderCreating = signal(false);
  distributorError = '';
  newDistCompany = '';
  newDistCity = '';
  newDistDiscountStr = '40';
  newDistCreditLimitStr = '';
  newDistTargetStr = '';
  newDistOpeningDebtStr = '0';
  newDistPhone = '';

  financialModal = signal(false);
  financialSaving = signal(false);
  financialError = '';
  editingFinancialDistributor: Distributor | null = null;
  editCreditLimitStr = '';
  editDebtStr = '';

  // Data now comes from Supabase via services (mapped to the camelCase shapes the template uses).
  distributors = signal<Distributor[]>([]);
  products = signal<Product[]>([]);
  orders = signal<Order[]>([]);

  // Services
  private authService = inject(AuthService);
  private productService = inject(ProductService);
  private distributorService = inject(DistributorService);
  private orderService = inject(OrderService);
  private paymentService = inject(PaymentService);
  private messageService = inject(MessageService);
  private notificationService = inject(NotificationService);
  readonly accountService = inject(AccountService);
  private calendarTimer?: ReturnType<typeof setInterval>;

  async ngOnInit(): Promise<void> {
    this.calendarTimer = setInterval(() => this.refreshCalendarMonth(), 60000);
    // Restore an existing Supabase session, if any.
    await this.authService.loadProfile();
    if (this.authService.signedIn()) {
      this.applyAuthState();
      await this.reloadAll();
    }
  }

  ngOnDestroy(): void {
    if (this.calendarTimer) clearInterval(this.calendarTimer);
  }

  @HostListener('window:focus')
  refreshCalendarMonth(): void {
    const month = orderMonthKey(new Date().toISOString());
    if (month === this.debtCurrentMonth) return;
    const previous = this.debtCurrentMonth;
    this.debtCurrentMonth = month;
    this.CURRENT_MONTH = month;
    if (this.debtMonth() === previous) this.debtMonth.set(month);
    if (this.distributorOrderMonth() === previous) this.distributorOrderMonth.set(month);
    this.editingOpeningDebtId.set(null);
    if (this.signedIn() && this.activeScreen() === 'debts') void this.monthlyDebtService.load(this.debtMonth());
  }

  private applyAuthState(): void {
    const profile = this.authService.profile();
    this.role.set(this.authService.role());
    this.currentUser.set(profile
      ? { id: profile.id, name: profile.full_name, login: '', password: '', role: profile.role, distributorId: profile.distributor_id ?? undefined }
      : null);
    if (profile?.distributor_id != null) this.selectedDistributorId.set(profile.distributor_id);
    this.signedIn.set(true);
  }

  // Load everything from Supabase and map snake_case rows to the camelCase view shapes.
  private async reloadAll(): Promise<void> {
    await Promise.all([
      this.productService.load(),
      this.distributorService.load(),
      this.orderService.load(),
      this.paymentService.load(),
      this.messageService.load(),
      this.notificationService.load(),
      this.monthlyDebtService.load(this.debtMonth()),
      ...(this.distributorDetailId() && this.detailActiveMonth() !== 'all'
        ? [this.detailMonthlyDebtService.load(this.detailActiveMonth())] : []),
    ]);
    this.products.set(this.productService.products().map(p => ({
      id: p.id, barcode: p.barcode, name: p.name, publisher: p.publisher,
      category: p.category, basePrice: p.base_price,
      discountOverride: p.discount_override ?? undefined,
      coverUrl: this.productService.coverUrl(p.cover_path),
      packSize: p.pack_size ?? null,
    })));
    const statsById = new Map(this.distributorService.stats().map(s => [s.distributor_id, s]));
    this.distributors.set(this.distributorService.distributors().map(d => {
      const s = statsById.get(d.id);
      return {
        id: d.id, company: d.company, city: d.city, manager: '',
        target: s?.target ?? 0, achieved: s?.achieved ?? 0,
        discount: d.discount, creditLimit: d.credit_limit, debt: s?.debt ?? 0,
        historicalGoalPaid: this.distributorService.historicalGoalPayments().get(d.id),
        openingDebt: this.distributorService.openingDebts().get(d.id),
        phone: d.phone,
      };
    }));
    this.orders.set(this.orderService.orders().map(o => ({
      id: o.order_code ?? o.id, uuid: o.id, distributorId: o.distributor_id,
      status: o.status, amount: o.amount, createdAt: o.created_at,
      items: o.items.map(i => ({
        id: i.id, productId: i.product_id, name: i.name ?? '', barcode: i.barcode ?? '',
        publisher: i.publisher ?? '', qty: i.qty, unitPrice: i.unit_price,
        discount: i.discount, amount: i.amount,
      })),
      history: o.history.map(h => ({ date: h.changed_at, status: h.status, text: h.note })),
    })));
    this.payments.set(this.paymentService.payments().map(p => ({
      id: p.id, distributorId: p.distributor_id, amount: p.amount, date: p.paid_at, note: p.note,
    })));
    this.messages.set(this.messageService.messages().map(m => ({
      id: m.id, distributorId: m.distributor_id, from: '', text: m.body, date: m.created_at,
    })));
    // User management is admin-only (Edge Function rejects others).
    if (this.role() === 'admin') {
      await this.reloadAccounts();
    }
  }

  async reloadAccounts(): Promise<void> {
    if (this.role() !== 'admin') return;
    await this.accountService.load();
    this.accounts.set(this.accountService.accounts().map(a => ({
      id: a.id, name: a.full_name, login: a.login, password: '',
      role: a.role, distributorId: a.distributor_id ?? undefined,
    })));
  }

  adminMenu = [
    ['overview', 'Басқы бет'],
    ['goals', 'Мақсаттар'],
    ['distributors', 'Дистрибьюторлар'],
    ['price', 'Прайс-лист'],
    ['orders', 'Тапсырыстар'],
    ['debts', 'Қарыз және лимит'],
    ['users', 'Пайдаланушылар'],
    ['analytics', 'Аналитика'],
    ['notifications', 'Хабарламалар']
  ];

  distributorMenu = [
    ['overview', 'Менің прогресім'],
    ['price', 'Прайс-лист'],
    ['orders', 'Тапсырыстар'],
    ['debts', 'Қарызым'],
    ['notifications', 'Хабарламалар']
  ];

  managerMenu = [
    ['overview', 'Басқы бет'],
    ['distributors', 'Дистрибьюторлар'],
    ['orders', 'Тапсырыстар'],
    ['debts', 'Қарыз және төлемдер'],
    ['price', 'Прайс-лист'],
    ['notifications', 'Хабарламалар']
  ];

  currentMenu = computed(() => {
    if (this.role() === 'distributor') return this.distributorMenu;
    return this.role() === 'manager' ? this.managerMenu : this.adminMenu;
  });

  payments = signal<Payment[]>([]);

  paymentFilterDistId = signal<number>(0); // 0 = барлығы (тек admin/manager үшін)

  messages = signal<DistMessage[]>([]);

  messageModalOpen = signal(false);
  messageDistId = signal<number | null>(null);
  messageText = '';

  paymentsByDist = computed(() => {
    const map = new Map<number, number>();
    for (const p of this.payments()) {
      map.set(p.distributorId, (map.get(p.distributorId) ?? 0) + p.amount);
    }
    return map;
  });

  // debt now comes already-computed from the distributor_stats view (payments already netted),
  // so we no longer subtract payments here — just expose distributors as-is.
  effectiveDistributors = computed(() => this.distributors());

  visibleDistributors = computed(() => {
    const all = this.effectiveDistributors();
    if (this.role() === 'distributor') {
      return all.filter((item) => item.id === this.selectedDistributorId());
    }
    return all;
  });

  readonly paymentFilterDistributors = computed(() =>
    [...this.visibleDistributors()].sort((a, b) => a.company.localeCompare(b.company, 'kk'))
  );

  selectedDistributor = computed(() =>
    this.effectiveDistributors().find((item) => item.id === this.selectedDistributorId()) ?? this.effectiveDistributors()[0]
  );

  visibleOrders = computed(() => {
    if (this.role() === 'admin') return this.orders();
    const allowed = new Set(this.visibleDistributors().map((item) => item.id));
    return this.orders().filter((order) => allowed.has(order.distributorId));
  });

  // Orders needing manager attention: pending + draft (draft = limit exceeded, needs review)
  pendingOrders = computed(() =>
    this.visibleOrders().filter(o => o.status === 'pending' || o.status === 'draft')
  );

  selectedOrder = computed<Order | null>(() =>
    this.orderEditDraft()?.id === this.selectedOrderId() ? this.orderEditDraft() :
      this.visibleOrders().find((order) => order.id === this.selectedOrderId()) ?? null
  );

  // Orders sorted: pending & draft first, then confirmed, shipped, delivered last
  sortedVisibleOrders = computed(() => {
    const priority: Record<string, number> = {
      pending: 0, draft: 1, confirmed: 2, shipped: 3, delivered: 4, cancelled: 5
    };
    return [...this.visibleOrders()].sort((a, b) => {
      const p = priority[a.status] - priority[b.status];
      return p !== 0 ? p : b.createdAt.localeCompare(a.createdAt);
    });
  });

  sortedOrderItems = computed(() => {
    const order = this.selectedOrder();
    if (!order) return [];
    return [...order.items].sort((a, b) => {
      if (this.orderItemSort() === 'qty') return b.qty - a.qty;
      if (this.orderItemSort() === 'amount') return b.amount - a.amount;
      return a.name.localeCompare(b.name);
    });
  });

  totalTarget = computed(() => this.visibleDistributors().reduce((sum, d) => sum + d.target, 0));
  totalAchieved = computed(() => this.visibleDistributors().reduce((sum, d) => sum + d.achieved, 0));
  totalDebt = computed(() => this.visibleDistributors().reduce((sum, d) => sum + d.debt, 0));
  totalCredit = computed(() => this.visibleDistributors().reduce((sum, d) => sum + d.creditLimit, 0));
  totalPaid = computed(() => this.visibleDistributors().reduce((sum, d) => sum + this.goalPaidAmount(d), 0));

  categories = computed(() => ['Барлығы', ...new Set(this.products().map((p) => p.category))]);
  filteredProducts = computed(() => {
    const query = this.productQuery().trim().toLowerCase();
    const category = this.selectedCategory();
    return this.products().filter((product) =>
      (category === 'Барлығы' || product.category === category) &&
      [product.name, product.publisher, product.barcode, product.category]
        .join(' ').toLowerCase().includes(query)
    );
  });

  displayedProducts = computed(() => {
    const defaultCount = this.priceViewMode() === 'grid' ? 8 : 40;
    return this.filteredProducts().slice(0, Math.max(this.priceDisplayCount(), defaultCount));
  });

  adminFilteredProducts = computed(() => this.filteredProducts());
  adminDisplayedProducts = computed(() => this.adminFilteredProducts().slice(0, Math.max(this.priceDisplayCount(), 40)));

  isColVisible(col: string): boolean {
    return !this.hiddenColumns().includes(col);
  }

  toggleColumn(col: string): void {
    this.hiddenColumns.update(list =>
      list.includes(col) ? list.filter(c => c !== col) : [...list, col]
    );
  }

  addItemFilteredProducts = computed(() => {
    const q = this.addItemQuery().trim().toLowerCase();
    return this.products()
      .filter(p => !q || p.name.toLowerCase().includes(q) || p.publisher.toLowerCase().includes(q))
      .slice(0, 20);
  });

  priceDraftItems = computed(() =>
    this.products()
      .map((product) => ({
        product,
        qty: this.priceQty(product.id),
        amount: this.myPrice(product) * this.priceQty(product.id)
      }))
      .filter((item) => item.qty > 0)
  );

  priceDraftTotal = computed(() =>
    this.priceDraftItems().reduce((sum, item) => sum + item.amount, 0)
  );

  remainingLimit = computed(() =>
    Math.max(0, this.selectedDistributor().creditLimit - this.selectedDistributor().debt)
  );

  // Distributor detail computeds
  readonly YEAR_MONTHS = [
    '2026-01','2026-02','2026-03','2026-04','2026-05','2026-06',
    '2026-07','2026-08','2026-09','2026-10','2026-11','2026-12'
  ];
  // Current active month — distributors cannot go beyond this
  CURRENT_MONTH = this.currentMonthKey();

  // Distributor order month selection
  distributorOrderMonth = signal<string>(this.CURRENT_MONTH);

  // Available months for distributor (current + past only)
  distributorAvailableMonths = computed(() => {
    return [...new Set([this.CURRENT_MONTH, ...this.visibleOrders().map(o => orderMonthKey(o.createdAt))])]
      .filter(m => m && m <= this.CURRENT_MONTH).sort().reverse();
  });

  // Distributor's orders filtered by selected month
  distributorMonthOrders = computed(() => {
    const m = this.distributorOrderMonth();
    return filterOrderHistory(this.visibleOrders(), m, this.selectedDistributorId());
  });

  isCurrentMonth = computed(() => this.distributorOrderMonth() === this.CURRENT_MONTH);

  // Pre-computed: order counts per month for distributor
  distributorOrderCountByMonth = computed(() => {
    const map: Record<string, number> = {};
    this.visibleOrders().forEach(o => {
      const m = orderMonthKey(o.createdAt);
      map[m] = (map[m] ?? 0) + 1;
    });
    return map;
  });

  // Orders for distributor in the currently selected month
  distributorCurrentMonthOrders = computed(() => {
    return this.distributorMonthOrders();
  });

  // Manager monthly filter
  managerOrderMonth = signal<string>('all');
  orderFilterDistributorId = signal(0);

  managerDistributorOrders = computed(() => {
    const id = this.orderFilterDistributorId();
    return this.sortedVisibleOrders().filter(o => id === 0 || o.distributorId === id);
  });

  setOrderDistributorFilter(id: number): void {
    if (this.orderEditSaving()) return;
    this.orderFilterDistributorId.set(id);
    this.cancelOrderEdit();
    this.selectedOrderId.set('');
  }

  setOrderHistoryMonth(month: string): void {
    if (this.orderEditSaving() || (month !== 'all' && (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month > this.CURRENT_MONTH))) return;
    if (this.role() === 'distributor') this.distributorOrderMonth.set(month);
    else this.managerOrderMonth.set(month);
    this.cancelOrderEdit();
    this.selectedOrderId.set('');
  }

  // months that appear in manager's order list (for tab badges)
  managerOrderMonthCounts = computed(() => {
    const map: Record<string, number> = {};
    this.managerDistributorOrders().forEach(o => {
      const m = orderMonthKey(o.createdAt);
      map[m] = (map[m] ?? 0) + 1;
    });
    return map;
  });

  // months with orders, sorted ascending
  managerAvailableMonths = computed(() =>
    Object.keys(this.managerOrderMonthCounts()).sort()
  );

  // Admin/manager orders list — filtered by month and optionally by distributor
  adminManagerOrders = computed(() => {
    const m = this.managerOrderMonth();
    return filterOrderHistory(this.managerDistributorOrders(), m);
  });

  selectedDetailDistributor = computed(() => {
    const id = this.distributorDetailId();
    return id ? this.effectiveDistributors().find(d => d.id === id) ?? null : null;
  });

  readonly detailFinancials = computed(() => {
    const distributor = this.selectedDetailDistributor();
    if (!distributor) return null;
    if (this.detailActiveMonth() === 'all') {
      return { debt: distributor.debt, creditLimit: distributor.creditLimit };
    }
    if (this.detailMonthlyDebtService.loading() || this.detailMonthlyDebtService.error()) return null;
    const row = this.detailMonthlyDebtService.rows().find(item => item.distributor_id === distributor.id);
    return row ? { debt: row.debt, creditLimit: row.credit_limit } : null;
  });

  async changeDetailMonth(month: string): Promise<void> {
    if (month !== 'all' && (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month > this.debtCurrentMonth)) return;
    this.detailActiveMonth.set(month);
    if (month !== 'all') await this.detailMonthlyDebtService.load(month);
  }

  distributorDetailOrders = computed(() => {
    const id = this.distributorDetailId();
    if (!id) return [];
    return this.orders().filter(o => o.distributorId === id);
  });

  // months that have at least one order — used for tab badges
  detailMonthStats = computed(() => {
    const map: Record<string, { orderCount: number; total: number; itemCount: number }> = {};
    this.distributorDetailOrders().forEach(o => {
      const m = o.createdAt.substring(0, 7);
      if (!map[m]) map[m] = { orderCount: 0, total: 0, itemCount: 0 };
      map[m].orderCount++;
      map[m].total += o.amount;
      map[m].itemCount += o.items.reduce((s, i) => s + i.qty, 0);
    });
    return map;
  });

  // orders filtered by selected month (or all)
  detailFilteredOrders = computed(() => {
    const m = this.detailActiveMonth();
    const all = this.distributorDetailOrders();
    if (m === 'all') return all;
    return all.filter(o => o.createdAt.startsWith(m));
  });

  // books aggregated for the filtered period
  distributorBooksAggregated = computed(() => {
    const map: Record<number, { name: string; publisher: string; qty: number; amount: number }> = {};
    this.detailFilteredOrders().forEach(order => {
      order.items.forEach(item => {
        if (!map[item.productId]) {
          map[item.productId] = { name: item.name, publisher: item.publisher, qty: 0, amount: 0 };
        }
        map[item.productId].qty += item.qty;
        map[item.productId].amount += item.amount;
      });
    });
    return Object.values(map).sort((a, b) => b.amount - a.amount);
  });

  // Auto-generated notifications from real data — рөл бойынша шектелген (тек өзіне қатыстысын көреді)
  // Notifications now come from the public.notifications view (RLS already scopes them per role).
  computedNotifications = computed((): AppNotif[] =>
    this.notificationService.notifications().map((n, idx) => ({
      id: idx + 1, type: n.type, title: n.title, body: n.body,
      date: n.date, distributorId: n.distributor_id,
    }))
  );

  async login(): Promise<void> {
    const err = await this.authService.login(this.email, this.password);
    if (err) { this.loginError = err; return; }
    this.loginError = '';
    this.applyAuthState();
    this.activeScreen.set('overview');
    await this.reloadAll();
  }

  async loginDemo(role: Role): Promise<void> {
    const creds: Record<Role, { login: string; password: string }> = {
      admin: { login: 'admin', password: 'admin2026' },
      manager: { login: 'marjan', password: 'manager2026' },
      distributor: { login: 'astana', password: 'kitapal2026' },
    };
    this.email = creds[role].login;
    this.password = creds[role].password;
    await this.login();
  }

  async logout(): Promise<void> {
    await this.authService.logout();
    this.signedIn.set(false);
    this.password = '';
    this.loginError = '';
    this.currentUser.set(null);
    this.profileOpen.set(false);
  }

  async changePassword(): Promise<void> {
    if (!this.currentPwd || !this.newPwd || !this.confirmPwd) {
      this.pwdMsg = 'Барлық өрісті толтырыңыз';
      this.pwdMsgType = 'error';
      return;
    }
    if (this.newPwd !== this.confirmPwd) {
      this.pwdMsg = 'Жаңа пароль сәйкес келмейді';
      this.pwdMsgType = 'error';
      return;
    }
    if (this.newPwd.length < 6) {
      this.pwdMsg = 'Пароль кемінде 6 таңба болуы керек';
      this.pwdMsgType = 'error';
      return;
    }
    const err = await this.authService.changePassword(this.newPwd);
    if (err) { this.pwdMsg = err; this.pwdMsgType = 'error'; return; }
    this.pwdMsg = 'Пароль сәтті өзгертілді!';
    this.pwdMsgType = 'success';
    this.currentPwd = '';
    this.newPwd = '';
    this.confirmPwd = '';
  }

  openCreateProduct(): void {
    if (this.role() !== 'admin' && this.role() !== 'manager') return;
    this.editingProductId.set(null);
    this.resetCoverPreview();
    this.creatingProduct.set(true);
    this.productError = '';
    this.editProdName = '';
    this.editProdPublisher = '';
    this.editProdBarcode = '';
    this.editProdCategory = 'Кітаптар';
    this.editProdBasePrice = 0;
    this.editProdPackSize = null;
    this.editProdDiscountPercent = null;
  }

  closeProductModal(): void {
    if (this.productSaving()) return;
    this.resetCoverPreview();
    this.editingProductId.set(null);
    this.creatingProduct.set(false);
    this.productError = '';
  }

  openEditProduct(product: Product): void {
    if (!['admin', 'manager'].includes(this.role())) return;
    this.resetCoverPreview(product.coverUrl);
    this.creatingProduct.set(false);
    this.productError = '';
    this.editingProductId.set(product.id);
    this.editProdName = product.name;
    this.editProdPublisher = product.publisher;
    this.editProdBarcode = product.barcode;
    this.editProdCategory = product.category;
    this.editProdBasePrice = product.basePrice;
    this.editProdPackSize = product.packSize ?? null;
    this.editProdDiscountPercent = product.discountOverride == null ? null : Math.round(product.discountOverride * 10000) / 100;
  }

  async deleteEditedProduct(): Promise<void> {
    if (this.productSaving() || (this.role() !== 'admin' && this.role() !== 'manager')) return;
    const id = this.editingProductId();
    const product = this.products().find(p => p.id === id);
    if (!id || !product || this.creatingProduct()) return;
    this.productError = '';
    if (product.barcode === 'OPENING-BALANCE') {
      this.productError = 'Бастапқы сальдо қызметтік жазбасын жоюға болмайды.';
      return;
    }
    if (!confirm(`«${product.name}» кітабын прайстан жоясыз ба? Бұрынғы тапсырыстар сақталады.`)) return;
    this.productSaving.set(true);
    try {
      const error = await this.productService.remove(id);
      if (error) { this.productError = error; return; }
      this.priceQuantities.update(quantities => {
        const next = { ...quantities };
        delete next[id];
        return next;
      });
      await this.reloadAll();
      this.editingProductId.set(null);
      this.productQuery.set('');
    } catch {
      this.productError = 'Кітапты жою мүмкін болмады. Байланысты тексеріп, қайта көріңіз.';
    } finally {
      this.productSaving.set(false);
    }
  }

  async saveEditProduct(): Promise<void> {
    if (this.productSaving()) return;
    if (this.role() !== 'admin' && this.role() !== 'manager') return;
    const id = this.editingProductId();
    const creating = this.creatingProduct();
    if (!creating && !id) return;
    const input = {
      name: this.editProdName.trim(), barcode: this.editProdBarcode.trim(),
      publisher: this.editProdPublisher.trim(), category: this.editProdCategory.trim(),
      base_price: Number(this.editProdBasePrice),
      pack_size: this.editProdPackSize == null ? null : Number(this.editProdPackSize),
      discount_override: this.editProdDiscountPercent == null ? null : Number(this.editProdDiscountPercent) / 100,
    };
    this.productError = '';
    if (input.discount_override !== null && (!Number.isFinite(input.discount_override) || input.discount_override < 0 || input.discount_override > 1)) {
      this.productError = 'Жеңілдік 0–100% аралығында болуы керек.';
      return;
    }
    if (input.pack_size !== null && (!Number.isInteger(input.pack_size) || input.pack_size <= 0 || input.pack_size > 2147483647)) {
      this.productError = 'Пачкадағы сан оң бүтін сан болуы керек. Белгісіз болса, бос қалдырыңыз.';
      return;
    }
    if (!input.name || !input.barcode || !input.publisher) {
      this.productError = 'Кітап атауын, штрихкодын және баспасын толтырыңыз.';
      return;
    }
    if (!Number.isFinite(input.base_price) || input.base_price <= 0) {
      this.productError = 'Негізгі баға нөлден үлкен болуы керек.';
      return;
    }
    if (this.products().some(p => p.barcode === input.barcode && p.id !== id)) {
      this.productError = 'Бұл штрихкодпен кітап бұрыннан бар.';
      return;
    }
    this.productSaving.set(true);
    try {
      const error = creating ? await this.productService.create(input)
        : this.role() === 'admin' ? await this.productService.update(id!, input) : await this.productService.setPriceAndPackSize(id!, input.base_price, input.pack_size);
      if (error) { this.productError = error; return; }
      if (!creating && this.editCoverChanged) {
        const coverError = await this.productService.saveCover(id!, this.editCoverFile);
        if (coverError) { this.productError = coverError; return; }
      }
      await this.reloadAll();
      if (creating) {
        this.selectedCategory.set('Барлығы');
        this.productQuery.set(input.barcode);
        this.priceDisplayCount.set(40);
      }
      this.editingProductId.set(null);
      this.creatingProduct.set(false);
      this.resetCoverPreview();
    } catch {
      this.productError = 'Кітап сақталмады. Байланысты тексеріп, қайта көріңіз.';
    } finally {
      this.productSaving.set(false);
    }
  }

  monthLabel(month: string): string {
    const labels: Record<string, string> = {
      '01': 'Қаңтар', '02': 'Ақпан', '03': 'Наурыз', '04': 'Сәуір',
      '05': 'Мамыр', '06': 'Маусым', '07': 'Шілде', '08': 'Тамыз',
      '09': 'Қыркүйек', '10': 'Қазан', '11': 'Қараша', '12': 'Желтоқсан',
    };
    const [year, m] = month.split('-');
    return `${labels[m] ?? m} ${year}`;
  }

  getDistributorById(id: number): Distributor | undefined {
    return this.effectiveDistributors().find(d => d.id === id);
  }

  openPaymentModal(distId: number): void {
    this.paymentDistId.set(distId);
    this.paymentAmountStr = '';
    this.paymentNoteStr = '';
    this.paymentDateStr = this.todayDateKey();
    this.paymentSaving.set(false);
    this.paymentModalOpen.set(true);
  }

  filteredPayments = computed(() => {
    const list = this.payments().filter(p => p.date.startsWith(this.debtMonth())).slice().reverse();
    if (this.role() === 'distributor') {
      return list.filter(p => p.distributorId === this.selectedDistributorId());
    }
    const distId = this.paymentFilterDistId();
    return distId === 0 ? list : list.filter(p => p.distributorId === distId);
  });

  paymentTotalByFilter = computed(() =>
    this.filteredPayments().reduce((s, p) => s + p.amount, 0)
  );

  async deletePayment(id: number): Promise<void> {
    await this.paymentService.remove(id);
    await this.reloadAll();
  }

  async savePayment(): Promise<void> {
    if (this.paymentSaving()) return;
    const amount = parseFloat(this.paymentAmountStr);
    const distId = this.paymentDistId();
    if (!amount || amount <= 0 || !distId) return;
    this.paymentSaving.set(true);
    try {
      const err = await this.paymentService.add(distId, amount, this.paymentDateStr || this.todayDateKey(), this.paymentNoteStr);
      if (err) { console.error('savePayment:', err); alert('Төлем сақталмады: ' + err); return; }
      await this.reloadAll();
      this.paymentModalOpen.set(false);
    } finally {
      this.paymentSaving.set(false);
    }
  }

  paymentsForDist(distId: number): Payment[] {
    return this.payments().filter(p => p.distributorId === distId);
  }

  startEditDiscount(d: Distributor): void {
    this.editingDiscountDistId.set(d.id);
    this.editDiscountStr = String(Math.round(d.discount * 100));
  }

  async saveDiscount(distId: number): Promise<void> {
    if (this.role() !== 'admin') return;
    const pct = parseFloat(this.editDiscountStr);
    if (isNaN(pct) || pct < 0 || pct > 100) return;
    await this.distributorService.setDiscount(distId, pct / 100);
    await this.reloadAll();
    this.editingDiscountDistId.set(null);
  }

  startEditTarget(d: Distributor): void {
    if (this.targetSaving()) return;
    this.editingTargetDistId.set(d.id);
    this.editingTargetPeriod = this.distributorService.currentPeriod();
    this.editTargetStr = String(d.target);
    this.editHistoricalGoalPaid = d.historicalGoalPaid ?? 0;
    this.targetSaveError = '';
  }

  async saveTarget(distId: number): Promise<void> {
    if (this.role() !== 'admin' || this.targetSaving() || this.editingTargetDistId() !== distId) return;
    const period = this.distributorService.currentPeriod();
    if (period !== this.editingTargetPeriod) {
      this.targetSaveError = 'Мақсат кезеңі ауысты. Өңдеуді қайта ашыңыз.';
      return;
    }

    const amount = Number(this.editTargetStr);
    const historicalPaid = this.editHistoricalGoalPaid;
    if (!String(this.editTargetStr ?? '').trim() || !Number.isFinite(amount) ||
        historicalPaid === null || !Number.isFinite(historicalPaid) ||
        amount < 0 || amount > 999999999999.99 || historicalPaid < 0 || historicalPaid > 999999999999.99) {
      this.targetSaveError = 'Мақсат пен бұрынғы төлем сомасын дұрыс енгізіңіз.';
      return;
    }

    this.targetSaving.set(true);
    this.targetSaveError = '';
    try {
      const error = await this.distributorService.setTarget(distId, period, amount, historicalPaid);
      if (error) {
        this.targetSaveError = 'Мақсат сақталмады. ' + error;
        return;
      }
      await this.reloadAll();
      this.editingTargetDistId.set(null);
    } finally {
      this.targetSaving.set(false);
    }
  }

  async createNewPeriodTargets(): Promise<void> {
    if (this.role() !== 'admin') return;
    await this.distributorService.ensureCurrentPeriodTargets();
    await this.reloadAll();
  }

  currentPeriodLabel(): string {
    return periodLabel(this.distributorService.currentPeriod());
  }

  openDistributorModal(): void {
    this.newDistCompany = '';
    this.newDistCity = '';
    this.newDistDiscountStr = '40';
    this.newDistCreditLimitStr = '';
    this.newDistTargetStr = '';
    this.newDistOpeningDebtStr = '0';
    this.newDistPhone = '';
    this.distributorError = '';
    this.distributorSaving.set(false);
    this.distributorModal.set(true);
  }

  openFinancialModal(distributor: Distributor): void {
    if (this.role() !== 'admin') return;
    this.editingFinancialDistributor = distributor;
    this.editCreditLimitStr = String(distributor.creditLimit);
    this.editDebtStr = String(distributor.debt);
    this.financialError = '';
    this.financialSaving.set(false);
    this.financialModal.set(true);
  }

  async saveFinancials(): Promise<void> {
    const distributor = this.editingFinancialDistributor;
    if (this.role() !== 'admin' || !distributor || this.financialSaving()) return;

    const creditLimit = Number(this.editCreditLimitStr);
    const debt = Number(this.editDebtStr);
    if (!Number.isFinite(creditLimit) || creditLimit < 0 || !Number.isFinite(debt) || debt < 0) {
      this.financialError = 'Лимит пен қарыз 0 немесе одан жоғары болуы керек';
      return;
    }

    this.financialSaving.set(true);
    this.financialError = '';
    try {
      const error = await this.distributorService.updateFinancials(distributor.id, creditLimit, debt, distributor.debt);
      if (error) {
        this.financialError = error;
        return;
      }
      await this.reloadAll();
      this.financialModal.set(false);
      this.editingFinancialDistributor = null;
    } finally {
      this.financialSaving.set(false);
    }
  }

  async deleteDistributor(distId: number, event?: Event): Promise<void> {
    event?.stopPropagation();
    if (this.role() !== 'admin' || this.distributorDeleting()) return;
    const distributor = this.getDistributorById(distId);
    if (!distributor) return;
    const confirmed = confirm(`Удалить дистрибьютора "${distributor.company}"?`);
    if (!confirmed) return;

    this.distributorDeleteError.set('');
    this.distributorDeleteErrorId.set(null);
    this.distributorDeleting.set(true);
    try {
      const error = await this.distributorService.deleteIfEmpty(distId);
      if (error) {
        this.distributorDeleteError.set(error);
        this.distributorDeleteErrorId.set(distId);
        return;
      }

      await this.reloadAll();
      this.distributorDetailId.set(null);
      this.detailActiveMonth.set('all');
      const firstDistributor = this.visibleDistributors()[0] ?? this.distributors()[0];
      if (firstDistributor) this.selectedDistributorId.set(firstDistributor.id);
    } finally {
      this.distributorDeleting.set(false);
    }
  }

  async saveDistributor(): Promise<void> {
    if (this.role() !== 'admin' || this.distributorSaving()) return;
    const company = this.newDistCompany.trim();
    const city = this.newDistCity.trim();
    const discountPct = Number(this.newDistDiscountStr);
    const creditLimit = Number(this.newDistCreditLimitStr);
    const target = Number(this.newDistTargetStr);
    const openingDebt = Number(this.newDistOpeningDebtStr || 0);

    if (!company || !city) {
      this.distributorError = 'Компания және қала міндетті';
      return;
    }
    if (!Number.isFinite(discountPct) || discountPct < 0 || discountPct > 100) {
      this.distributorError = 'Жеңілдік 0 мен 100 арасында болуы керек';
      return;
    }
    if (!Number.isFinite(creditLimit) || creditLimit < 0 || !Number.isFinite(target) || target < 0 || !Number.isFinite(openingDebt) || openingDebt < 0) {
      this.distributorError = 'Сомалар 0 немесе одан жоғары болуы керек';
      return;
    }

    this.distributorSaving.set(true);
    try {
      const result = await this.distributorService.createWithOpeningBalance({
        company,
        city,
        discount: discountPct / 100,
        creditLimit,
        target,
        openingDebt,
        phone: this.newDistPhone.trim(),
      });
      if (typeof result === 'string') {
        this.distributorError = result;
        return;
      }

      await this.reloadAll();
      this.selectedDistributorId.set(result);
      this.distributorDetailId.set(result);
      this.detailActiveMonth.set('all');
      this.distributorModal.set(false);
    } finally {
      this.distributorSaving.set(false);
    }
  }

  openMessageModal(distId: number): void {
    this.messageDistId.set(distId);
    this.messageText = '';
    this.messageModalOpen.set(true);
  }

  async sendMessage(): Promise<void> {
    const distId = this.messageDistId();
    const text = this.messageText.trim();
    if (!distId || !text) return;
    await this.messageService.send(distId, text);
    await this.reloadAll();
    this.messageModalOpen.set(false);
  }

  messagesForDist(distId: number): DistMessage[] {
    return this.messages().filter(m => m.distributorId === distId).slice().reverse();
  }

  openAccountModal(): void {
    this.editingAccountId = null;
    this.newAccName = '';
    this.newAccLogin = '';
    this.newAccPassword = '';
    this.newAccRole = 'distributor';
    this.newAccDistributorId = 1;
    this.accountError = '';
    this.accountModal.set(true);
  }

  editAccount(acc: UserAccount): void {
    this.editingAccountId = acc.id;
    this.newAccName = acc.name;
    this.newAccLogin = acc.login;
    this.newAccPassword = '';
    this.newAccRole = acc.role;
    this.newAccDistributorId = acc.distributorId ?? 1;
    this.accountError = '';
    this.accountModal.set(true);
  }

  async saveAccount(): Promise<void> {
    if (!this.newAccLogin.trim() || !this.newAccName.trim()) return;
    const distId = this.newAccRole === 'distributor' ? Number(this.newAccDistributorId) : null;
    const err = this.editingAccountId != null
      ? await this.accountService.update(this.editingAccountId, this.newAccLogin.trim(), this.newAccName.trim(), this.newAccRole, distId, this.newAccPassword)
      : await this.accountService.create(this.newAccLogin.trim(), this.newAccName.trim(), this.newAccRole, distId, this.newAccPassword);
    if (err) { this.accountError = err; return; }
    await this.reloadAll();
    this.accountModal.set(false);
  }

  async deleteAccount(id: string): Promise<void> {
    const err = await this.accountService.remove(id);
    if (!err) await this.reloadAll();
  }

  navigate(screen: string): void {
    this.refreshCalendarMonth();
    if (screen === 'analytics' && this.role() !== 'admin') return;
    if (screen === 'orders' && this.role() !== 'distributor') {
      this.setOrderDistributorFilter(0);
    }
    this.activeScreen.set(screen);
    if (screen === 'users' && this.role() === 'admin') void this.reloadAccounts();
    if (screen === 'debts') void this.monthlyDebtService.load(this.debtMonth());
    this.distributorDetailId.set(null);
    this.detailActiveMonth.set('all');
  }

  openDistributorDetail(id: number): void {
    this.distributorDetailId.set(id);
    this.detailActiveMonth.set('all');
    this.distributorDeleteError.set('');
    this.distributorDeleteErrorId.set(null);
  }

  effectiveDiscount(product: Product, distributor = this.selectedDistributor()): number {
    return product.discountOverride ?? distributor.discount;
  }

  myPrice(product: Product): number {
    return Math.round(product.basePrice * (1 - this.effectiveDiscount(product)));
  }

  priceQty(productId: number): number {
    return this.priceQuantities()[productId] ?? 0;
  }

  setPriceQty(productId: number, value: string | number): void {
    const nextQty = Math.max(0, Number(value) || 0);
    this.priceQuantities.update((quantities) => ({ ...quantities, [productId]: nextQty }));
  }

  changePriceQty(productId: number, amount: number): void {
    this.setPriceQty(productId, this.priceQty(productId) + amount);
  }

  progress(distributor: Distributor): number {
    return distributor.target ? distributor.achieved / distributor.target : 0;
  }

  goalPaidAmount(distributor: Distributor): number {
    return (this.paymentsByDist().get(distributor.id) ?? 0) + (distributor.historicalGoalPaid ?? 0);
  }

  paymentProgress(distributor: Distributor): number {
    const paid = this.goalPaidAmount(distributor);
    return distributor.target ? paid / distributor.target : 0;
  }

  paymentProgressBarWidth(distributor: Distributor): number {
    return Math.min(100, this.paymentProgress(distributor) * 100);
  }

  async createOrder(): Promise<void> {
    if (this.orderCreating()) return;
    const product = this.products().find((item) => item.id === Number(this.orderProductId)) ?? this.products()[0];
    const distributor = this.selectedDistributor();
    if (!product || !distributor) return;
    this.orderCreating.set(true);
    try {
      const unitPrice = this.myPrice(product);
      const discount = this.effectiveDiscount(product);
      const amount = unitPrice * this.orderQty;
      const status = decideStatus(distributor.debt, amount, distributor.creditLimit);
      const err = await this.orderService.create(distributor.id,
        [{ productId: product.id, qty: this.orderQty, unitPrice, discount }], status);
      if (err) { console.error('createOrder:', err); alert('Тапсырыс жіберілмеді: ' + err); return; }
      await this.reloadAll();
      this.distributorOrderMonth.set(this.CURRENT_MONTH);
      const newest = this.orders().find(o => o.distributorId === distributor.id);
      if (newest) this.selectedOrderId.set(newest.id);
    } finally {
      this.orderCreating.set(false);
    }
  }

  async createOrderFromPrice(): Promise<void> {
    const items = this.priceDraftItems();
    if (items.length === 0 || this.orderCreating()) return;
    const distributor = this.selectedDistributor();
    if (!distributor) return;
    this.orderCreating.set(true);
    try {
      const amount = this.priceDraftTotal();
      const status = decideStatus(distributor.debt, amount, distributor.creditLimit);
      const err = await this.orderService.create(distributor.id, items.map((item) => ({
        productId: item.product.id, qty: item.qty,
        unitPrice: this.myPrice(item.product), discount: this.effectiveDiscount(item.product),
      })), status);
      if (err) { console.error('createOrderFromPrice:', err); alert('Тапсырыс жіберілмеді: ' + err); return; }
      await this.reloadAll();
      this.priceQuantities.set({});
      this.distributorOrderMonth.set(this.CURRENT_MONTH);
      const newest = this.orders().find(o => o.distributorId === distributor.id);
      if (newest) this.selectedOrderId.set(newest.id);
      this.activeScreen.set('orders');
    } finally {
      this.orderCreating.set(false);
    }
  }

  openOrder(orderId: string): void {
    if (this.orderEditSaving()) return;
    this.cancelOrderEdit();
    this.selectedOrderId.set(orderId);
  }

  totalOrderQty(order: Order): number {
    return order.items.reduce((sum, item) => sum + item.qty, 0);
  }

  orderProductsLabel(order: Order): string {
    return order.items.length === 1 ? order.items[0].name : `${order.items.length} кітап`;
  }

  orderDistributor(order: Order): Distributor {
    return this.distributors().find((item) => item.id === order.distributorId) ?? this.distributors()[0];
  }

  async updateOrderStatus(orderId: string, status: OrderStatus, text: string): Promise<void> {
    const order = this.orders().find(o => o.id === orderId);
    if (!order?.uuid) return;
    await this.orderService.setStatus(order.uuid, status, text);
    await this.reloadAll();
  }

  async confirmOrder(orderId: string): Promise<void> {
    const order = this.orders().find(o => o.id === orderId);
    const note = order?.status === 'draft'
      ? 'Менеджер лимиттен асқанын растады (қолмен өткізілді)'
      : 'Менеджер тапсырысты растады';
    await this.updateOrderStatus(orderId, 'confirmed', note);
  }

  async shipOrder(orderId: string): Promise<void> {
    await this.updateOrderStatus(orderId, 'shipped', 'Менеджер тапсырысты жіберуге бекітті');
  }

  async cancelOrder(orderId: string): Promise<void> {
    await this.updateOrderStatus(orderId, 'cancelled', 'Менеджер тапсырысты қайтарды');
  }

  loadMorePrice(): void {
    const step = this.role() !== 'distributor' ? 40 : (this.priceViewMode() === 'grid' ? 8 : 40);
    this.priceDisplayCount.update(n => n + step);
  }

  statusLabel(status: OrderStatus): string {
    const labels: Record<OrderStatus, string> = {
      draft: 'Черновик', pending: 'Күтуде', confirmed: 'Расталды',
      shipped: 'Жіберілді', delivered: 'Жеткізілді', cancelled: 'Жойылды'
    };
    return labels[status];
  }

  orderBaseUnitPrice(item: Order['items'][number]): number {
    return undiscountedPrice(item.unitPrice, item.discount,
      this.products().find(p => p.id === item.productId)?.basePrice ?? 0);
  }

  orderBaseTotal(order: Order): number {
    return order.items.reduce((sum, item) =>
      sum + this.orderBaseUnitPrice(item) * item.qty, 0);
  }

  orderDiscountAmount(order: Order): number {
    return this.orderBaseTotal(order) - order.amount;
  }

  canEditOrder(order: Order): boolean {
    if (this.role() === 'distributor') {
      return order.distributorId === this.selectedDistributorId() && ['pending', 'draft'].includes(order.status);
    }
    return (this.role() === 'admin' || this.role() === 'manager') && ['pending', 'draft', 'confirmed', 'shipped'].includes(order.status);
  }

  canEditOrderPrice(order: Order): boolean {
    return (this.role() === 'admin' || this.role() === 'manager') && this.canEditOrder(order);
  }

  isOrderItemEditable(order: Order): boolean {
    return this.canEditOrder(order) && !this.orderEditSaving() &&
      (order.status !== 'shipped' || this.orderEditDraft()?.id === order.id);
  }

  startOrderEdit(): void {
    const order = this.selectedOrder();
    if (!order || order.status !== 'shipped' || !this.canEditOrder(order) || this.orderEditSaving()) return;
    this.orderEditError.set('');
    this.orderEditDraft.set({ ...order, items: order.items.map(item => ({ ...item })) });
  }

  cancelOrderEdit(): void {
    if (this.orderEditSaving()) return;
    this.orderEditDraft.set(null);
    this.orderEditError.set('');
    this.addItemModal.set(false);
  }

  setOrderDraftItems(items: OrderItem[]): void {
    const draft = this.orderEditDraft();
    if (!draft || this.orderEditSaving()) return;
    const updated = items.map(item => ({ ...item, amount: Math.round(item.qty * item.unitPrice * 100) / 100 }));
    this.orderEditDraft.set({ ...draft, items: updated, amount: updated.reduce((sum, item) => sum + item.amount, 0) });
  }

  trackOrderItem(_index: number, item: OrderItem): string {
    return `${item.productId}:${item.id ?? 'new'}`;
  }

  async saveOrderEdit(): Promise<void> {
    const draft = this.orderEditDraft();
    if (!draft?.uuid || this.orderEditSaving() || !this.canEditOrderPrice(draft)) return;
    if (!draft.items.length) { this.orderEditError.set('Кемінде бір кітап қалуы керек'); return; }
    this.orderEditSaving.set(true);
    this.orderEditError.set('');
    try {
      const error = await this.orderService.saveShippedItems(draft.uuid, draft.items);
      if (error) { this.orderEditError.set('Өзгерістер сақталмады: ' + error); return; }
      this.orderEditDraft.set(null);
      await this.reloadAll();
      globalThis.requestAnimationFrame?.(() => {
        globalThis.document?.getElementById('order-detail-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    } catch {
      this.orderEditError.set('Сақтау кезінде қате болды. Қайта көріңіз.');
    } finally {
      this.orderEditSaving.set(false);
    }
  }

  canAddItem(order: Order): boolean {
    if (this.role() === 'distributor') {
      return order.distributorId === this.selectedDistributorId() && ['pending', 'draft'].includes(order.status);
    }
    return (this.role() === 'admin' || this.role() === 'manager') &&
      (['pending', 'draft'].includes(order.status) || (order.status === 'shipped' && this.isOrderItemEditable(order)));
  }

  canDistributorCancel(order: Order): boolean {
    return this.role() === 'distributor' &&
      order.distributorId === this.selectedDistributorId() &&
      ['pending', 'draft'].includes(order.status);
  }

  canHardDeleteOrder(order: Order): boolean {
    if (this.role() === 'admin' || this.role() === 'manager') return true;
    return this.role() === 'distributor' &&
      order.distributorId === this.selectedDistributorId() && ['pending', 'draft', 'cancelled'].includes(order.status);
  }

  async distributorCancelOrder(orderId: string): Promise<void> {
    await this.permanentlyDeleteOrder(orderId);
  }

  async permanentlyDeleteOrder(orderId: string): Promise<void> {
    const order = this.orders().find(o => o.id === orderId);
    if (!order?.uuid || !this.canHardDeleteOrder(order)) return;
    const err = await this.orderService.hardDelete(order.uuid);
    if (err) { console.error('permanentlyDeleteOrder:', err); return; }
    await this.reloadAll();
    if (this.selectedOrderId() === orderId) {
      this.selectedOrderId.set('');
      this.addItemModal.set(false);
      this.shipModal.set(false);
    }
  }

  async removeOrderItem(orderId: string, productId: number): Promise<void> {
    const order = this.orderEditDraft()?.id === orderId ? this.orderEditDraft() : this.orders().find(o => o.id === orderId);
    if (!order || !this.canEditOrder(order)) return;
    const item = order?.items.find(i => i.productId === productId);
    if (!item) return;
    if (order.status === 'shipped') {
      if (this.isOrderItemEditable(order)) this.setOrderDraftItems(this.orderEditDraft()!.items.filter(i => i.productId !== productId));
      return;
    }
    if (!item.id) return;
    const err = await this.orderService.removeItem(item.id);
    if (err) { alert('Кітап өшірілмеді: ' + err); return; }
    await this.reloadAll();
  }

  async updateOrderItemQty(orderId: string, productId: number, newQty: number): Promise<void> {
    const order = this.orderEditDraft()?.id === orderId ? this.orderEditDraft() : this.orders().find(o => o.id === orderId);
    if (!order || !this.canEditOrder(order) || !Number.isFinite(newQty)) return;
    const item = order?.items.find(i => i.productId === productId);
    if (!item) return;
    if (order.status === 'shipped') {
      if (this.isOrderItemEditable(order)) this.setOrderDraftItems(this.orderEditDraft()!.items.map(i => i.productId === productId ? { ...i, qty: Math.max(1, Math.round(newQty)) } : i));
      return;
    }
    if (!item.id) return;
    const err = await this.orderService.updateItemQty(item.id, Math.max(1, Math.round(newQty) || 1));
    if (err) { alert('Саны сақталмады: ' + err); return; }
    await this.reloadAll();
  }

  updateOrderItemDiscount(orderId: string, productId: number, percent: number): void {
    const draft = this.orderEditDraft();
    if (!draft || draft.id !== orderId || !this.canEditOrderPrice(draft) ||
        !this.isOrderItemEditable(draft) || !Number.isFinite(percent) || percent < 0 || percent > 100) return;
    const item = draft.items.find(i => i.productId === productId);
    if (!item) return;
    const discount = Math.round(percent * 10) / 1000;
    const basePrice = item.discountBasePrice ?? this.orderBaseUnitPrice(item);
    const unitPrice = Math.round(basePrice * (1 - discount) * 100) / 100;
    this.setOrderDraftItems(draft.items.map(i => i.productId === productId
      ? { ...i, discount, unitPrice, discountBasePrice: basePrice } : i));
  }

  async updateOrderItemPrice(orderId: string, productId: number, newPrice: number): Promise<void> {
    const order = this.orderEditDraft()?.id === orderId ? this.orderEditDraft() : this.orders().find(o => o.id === orderId);
    if (!order || !this.canEditOrderPrice(order) || !Number.isFinite(newPrice) || newPrice < 0) return;
    const item = order.items.find(i => i.productId === productId);
    if (!item) return;
    const price = Math.round(newPrice * 100) / 100;
    if (order.status === 'shipped') {
      if (this.isOrderItemEditable(order)) this.setOrderDraftItems(this.orderEditDraft()!.items.map(i => i.productId === productId ? { ...i, unitPrice: price, discountBasePrice: undefined } : i));
      return;
    }
    if (price === item.unitPrice) return;
    if (!item.id) return;
    const err = await this.orderService.updateItemPrice(item.id, price);
    if (err) { alert('Баға сақталмады: ' + err); return; }
    await this.reloadAll();
  }

  async confirmAddItem(): Promise<void> {
    const order = this.selectedOrder();
    if (!order?.uuid || !this.canAddItem(order) || this.orderEditSaving()) return;
    const product = this.products().find(p => p.id === Number(this.addItemProductId));
    if (!product) return;
    // Close immediately so repeated clicks can't fire a second request
    this.addItemModal.set(false);
    this.addItemQuery.set('');
    const distributor = this.orderDistributor(order);
    const discount = this.effectiveDiscount(product, distributor);
    const unitPrice = Math.round(product.basePrice * (1 - discount));
    const qty = Math.max(1, Number(this.addItemQty) || 1);
    const existing = order.items.find(i => i.productId === product.id);
    if (order.status === 'shipped') {
      const items = existing ? order.items.map(i => i.productId === product.id ? { ...i, qty: i.qty + qty } : i) :
        [...order.items, { productId: product.id, name: product.name, barcode: product.barcode, publisher: product.publisher, qty, unitPrice, discount, amount: qty * unitPrice }];
      this.setOrderDraftItems(items);
      return;
    }
    if (existing?.id) {
      await this.orderService.updateItemQty(existing.id, existing.qty + qty);
    } else {
      await this.orderService.addItem(order.uuid, product.id, qty, unitPrice, discount);
    }
    await this.reloadAll();
  }

  openShipModal(): void {
    this.shipDate = '2026-06-11';
    this.trackingNumber = '';
    this.shipNotes = '';
    this.shipModal.set(true);
  }

  confirmShip(): void {
    const order = this.selectedOrder();
    if (!order || order.status !== 'confirmed') return;
    const note = `Жөнелтілді. Трек: ${this.trackingNumber || '—'}. Жеткізу: ${this.shipDate}`;
    this.updateOrderStatus(order.id, 'shipped', note);
    this.generateNakladnoy(order);
    this.shipModal.set(false);
  }

  generateNakladnoy(order: Order): void {
    const dist = this.getDistributorById(order.distributorId);
    if (!dist) return;
    const managerName = this.currentUser()?.name ?? 'Менеджер';

    // ── Document number & date ──
    const docNumMatch = order.id.match(/(\d+)$/);
    const docNum = docNumMatch ? String(parseInt(docNumMatch[1], 10)) : order.id;
    const d = new Date();
    const dateStr = `${d.getDate().toString().padStart(2,'0')}.${(d.getMonth()+1).toString().padStart(2,'0')}.${d.getFullYear()}`;

    // ── Number-to-words (Russian) ──
    const ones_m = ['','один','два','три','четыре','пять','шесть','семь','восемь','девять'];
    const ones_f = ['','одна','две','три','четыре','пять','шесть','семь','восемь','девять'];
    const teens_w = ['десять','одиннадцать','двенадцать','тринадцать','четырнадцать',
                     'пятнадцать','шестнадцать','семнадцать','восемнадцать','девятнадцать'];
    const tens_w  = ['','десять','двадцать','тридцать','сорок','пятьдесят',
                     'шестьдесят','семьдесят','восемьдесят','девяносто'];
    const hunds_w = ['','сто','двести','триста','четыреста','пятьсот',
                     'шестьсот','семьсот','восемьсот','девятьсот'];

    const chunk3 = (n: number, fem: boolean): string => {
      const h = Math.floor(n/100), tm = n%100, t = Math.floor(tm/10), o = n%10;
      let r = '';
      if (h > 0) r += hunds_w[h] + ' ';
      if (t === 1) r += teens_w[o] + ' ';
      else { if (t > 1) r += tens_w[t] + ' '; if (o > 0) r += (fem ? ones_f[o] : ones_m[o]) + ' '; }
      return r.trim();
    };
    const thouSuffix = (n: number) => { const t=n%100,o=n%10; return (t>=11&&t<=19)?'тысяч':o===1?'тысяча':(o>=2&&o<=4)?'тысячи':'тысяч'; };
    const milSuffix  = (n: number) => { const t=n%100,o=n%10; return (t>=11&&t<=19)?'миллионов':o===1?'миллион':(o>=2&&o<=4)?'миллиона':'миллионов'; };
    const numWords = (n: number, fem = false): string => {
      if (n === 0) return 'ноль';
      let r = '';
      const mil = Math.floor(n/1_000_000), tho = Math.floor((n%1_000_000)/1_000), rem = n%1_000;
      if (mil > 0) r += chunk3(mil,false)+' '+milSuffix(mil)+' ';
      if (tho > 0) r += chunk3(tho,true)+' '+thouSuffix(tho)+' ';
      if (rem > 0) r += chunk3(rem,fem);
      return r.trim();
    };
    const cap = (s: string) => s.charAt(0).toUpperCase()+s.slice(1);

    // ── Totals ──
    const totalQty    = order.items.reduce((s,i) => s+i.qty, 0);
    const totalAmount = order.amount;
    const qtyInWords  = cap(numWords(totalQty));
    const tengeInt    = Math.floor(totalAmount);
    const tiyn        = Math.round((totalAmount - tengeInt)*100);
    const amtInWords  = `${cap(numWords(tengeInt))} тенге ${tiyn.toString().padStart(2,'0')} тиын`;

    // ── Format numbers ──
    const fmt = (n: number) => n.toLocaleString('ru-RU', {minimumFractionDigits:2, maximumFractionDigits:2});

    // ── Item rows ──
    const itemRows = order.items.map((item, idx) => {
      const unitPrice = item.unitPrice;
      return `<tr>
        <td class="c">${idx+1}</td>
        <td class="l">${item.name}</td>
        <td class="c">${item.barcode}</td>
        <td class="c">шт</td>
        <td class="c">${item.qty}</td>
        <td class="c">${item.qty}</td>
        <td class="r">${fmt(unitPrice)}</td>
        <td class="r">${fmt(item.amount)}</td>
        <td class="r"></td>
      </tr>`;
    }).join('');

    // ── Flat data for CSV/Excel export (no rowspan/colspan — avoids Excel parsing corruption) ──
    const csvRowsData = order.items.map((item, idx) => ({
      num: idx + 1,
      name: item.name,
      barcode: item.barcode,
      qty: item.qty,
      unitPrice: item.unitPrice,
      basePrice: this.orderBaseUnitPrice(item),
      discountPct: Math.round(item.discount * 100),
      amount: item.amount
    }));
    const csvRowsJson = JSON.stringify(csvRowsData).replace(/</g, '\\u003c');

    // ── HTML (Form З-2) ──
    const html = `<!DOCTYPE html>
<html lang="ru"><head>
<meta charset="UTF-8">
<title>Накладная №${docNum} от ${dateStr}</title>
<style>
@page{size:A4 portrait;margin:12mm 10mm}
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:Arial,Helvetica,sans-serif;font-size:8.5pt;color:#000}
.top-wrapper{position:relative;min-height:68px;margin-bottom:4px}
.top-ref{position:absolute;top:0;right:0;text-align:right;font-size:7.5pt;line-height:1.4;font-style:italic}
.org-row{display:flex;align-items:baseline;gap:6px;margin-bottom:4px;margin-right:200px}
.org-label{white-space:nowrap;font-size:8pt}
.org-name{flex:1;border-bottom:1px solid #000;font-weight:bold;text-align:center;padding-bottom:1px;min-width:200px}
.iin-wrap{display:inline-flex;align-items:baseline;gap:4px;margin-left:6px}
.iin-val{border:1px solid #000;padding:2px 8px;font-weight:bold}
.doc-box{border-collapse:collapse;float:right;margin-top:4px}
.doc-box th,.doc-box td{border:1px solid #000;padding:2px 10px;text-align:center;font-size:8pt}
.doc-box th{font-weight:normal;font-size:7.5pt}
h1{text-align:center;font-size:10pt;font-weight:bold;text-transform:uppercase;margin:10px 0 6px;letter-spacing:.5px;clear:both}
.mt{width:100%;border-collapse:collapse;font-size:8pt;margin-bottom:6px}
.mt th,.mt td{border:1px solid #000;padding:3px 4px;vertical-align:middle}
.mt th{text-align:center;font-weight:normal;font-size:7.5pt}
.it{width:100%;border-collapse:collapse;font-size:8pt;margin-bottom:6px}
.it th,.it td{border:1px solid #000;padding:2px 4px;vertical-align:middle}
.it th{text-align:center;font-weight:bold;font-size:7.5pt}
.c{text-align:center}.r{text-align:right}.l{text-align:left}
.tr-tot td{font-weight:bold;background:#f5f5f5}
.propis{margin:4px 0 8px;font-size:8pt;line-height:1.6}
.sig-wrap{width:100%;font-size:8pt;line-height:2}
.sig-row{display:flex;gap:12px;margin-bottom:6px;align-items:flex-end}
.sig-block{display:inline-flex;align-items:flex-end;gap:4px}
.sig-line{border-bottom:1px solid #000;display:inline-block;min-width:80px}
.sig-hint{font-size:7pt;text-align:center;color:#444;display:block}
.sig-spacer{flex:1}
.mp{font-weight:bold;margin:4px 0}
.toolbar{position:fixed;top:12px;right:12px;display:flex;gap:8px;z-index:9999}
.tbtn{background:#B52278;color:#fff;border:none;border-radius:6px;padding:8px 16px;font-size:10.5pt;
  cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.3);white-space:nowrap}
.tbtn:disabled{opacity:.6;cursor:default}
.dl-wrap{position:relative}
.dl-menu{display:none;position:absolute;top:calc(100% + 4px);right:0;background:#fff;border:1px solid #d7dfdb;
  border-radius:6px;box-shadow:0 4px 14px rgba(0,0,0,.2);overflow:hidden;min-width:140px}
.dl-menu.open{display:block}
.dl-menu button{display:block;width:100%;text-align:left;background:#fff;color:#19221f;border:none;
  padding:9px 14px;font-size:10.5pt;cursor:pointer}
.dl-menu button:hover{background:#f6f9f7}
@media print{.toolbar{display:none}}
</style>
</head>
<body>
<div class="toolbar">
  <button class="tbtn" onclick="window.print()">🖨️ Басып шығару</button>
  <div class="dl-wrap">
    <button class="tbtn" id="btnDlToggle">📥 Жүктеу ▾</button>
    <div class="dl-menu" id="dlMenu">
      <button id="btnPdf">📄 PDF ретінде</button>
      <button id="btnXls">📊 Excel ретінде</button>
    </div>
  </div>
  <button class="tbtn" id="btnShare">📤 Бөлісу</button>
</div>

<div class="top-wrapper">
  <div class="top-ref">
    Приложение 26<br>к приказу Министра финансов<br>Республики Казахстан<br>от 20 декабря 2012 года № 562<br><br>
    <b>Форма 3-2</b>
  </div>
  <table class="doc-box">
    <tr><th>Номер документа</th><th>Дата составления</th></tr>
    <tr><td><b>${docNum}</b></td><td><b>${dateStr}</b></td></tr>
  </table>
  <div class="org-row">
    <span class="org-label">Организация (индивидуальный предприниматель)</span>
    <span class="org-name">Индивидуальный предприниматель "Kitapal Almaty"</span>
    <span class="iin-wrap">ИИН/БИН <span class="iin-val">771112301336</span></span>
  </div>
</div>

<h1>Накладная на отпуск запасов на сторону</h1>

<table class="mt">
  <tr>
    <th style="width:22%">Организация (индивидуальный предприниматель) - отправитель</th>
    <th style="width:22%">Организация (индивидуальный предприниматель) - получатель</th>
    <th style="width:20%">Ответственный за поставку (Ф.И.О.)</th>
    <th style="width:18%">Транспортная организация</th>
    <th style="width:18%">Товарно-транспортная накладная (номер, дата)</th>
  </tr>
  <tr>
    <td>ИП "Kitapal Almaty"</td>
    <td><b>${dist.company}</b></td>
    <td>${managerName}</td>
    <td></td>
    <td></td>
  </tr>
</table>

<table class="it">
  <thead>
    <tr>
      <th rowspan="3" style="width:4%">Номер по порядку</th>
      <th rowspan="3" style="width:30%">Наименование, характеристика</th>
      <th rowspan="3" style="width:13%">Номенклатурный номер</th>
      <th rowspan="3" style="width:5%">Единица измерения</th>
      <th colspan="2" style="width:12%">Количество</th>
      <th rowspan="3" style="width:13%">Цена за единицу, в KZT</th>
      <th rowspan="3" style="width:13%">Сумма с НДС, в KZT</th>
      <th rowspan="3" style="width:10%">Сумма НДС, в KZT</th>
    </tr>
    <tr><th>подлежит отпуску</th><th>отпущено</th></tr>
    <tr><th>5</th><th>6</th></tr>
    <tr><th>1</th><th>2</th><th>3</th><th>4</th><th></th><th></th><th>7</th><th>8</th><th>9</th></tr>
  </thead>
  <tbody>
    ${itemRows}
    <tr class="tr-tot">
      <td colspan="4" class="c"><b>Итого</b></td>
      <td class="c"><b>${totalQty}</b></td>
      <td class="c"><b>${totalQty}</b></td>
      <td></td>
      <td class="r"><b>${fmt(totalAmount)}</b></td>
      <td></td>
    </tr>
  </tbody>
</table>

<div class="propis">
  Всего отпущено количество запасов (прописью) &nbsp;<b><i>${qtyInWords}</i></b>
  &nbsp;&nbsp; на сумму (прописью), в KZT &nbsp;<b><i>${amtInWords}</i></b>
</div>

<div class="sig-wrap">
  <div class="sig-row">
    <span>Отпуск разрешил</span>
    <span class="sig-block">
      <span>Заведующий складом</span>
      <span class="sig-line">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</span>
      <span>/</span>
      <span class="sig-line">Ибрагимов К.С.</span>
    </span>
    <span class="sig-spacer"></span>
    <span>По доверенности №____________ от "____"_____________ 20___ года</span>
  </div>
  <div class="sig-row">
    <span style="margin-left:60px">выданной</span>
    <span class="sig-line" style="min-width:200px">&nbsp;</span>
  </div>
  <div class="sig-row">
    <span>Главный бухгалтер</span>
    <span class="sig-block">
      <span class="sig-line">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</span>
      <span>/</span>
      <span class="sig-line">Мырзабекова Ұ.М.</span>
    </span>
  </div>
  <div class="mp">М.П.</div>
  <div class="sig-row">
    <span>Отпустил</span>
    <span class="sig-block">
      <span class="sig-line">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</span>
      <span>/</span>
      <span class="sig-line">${managerName}</span>
    </span>
    <span class="sig-spacer"></span>
    <span>Запасы получил</span>
    <span class="sig-block">
      <span class="sig-line">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</span>
      <span>/</span>
      <span class="sig-line">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</span>
    </span>
  </div>
</div>

<script>
(function(){
  var docName = 'Nakladnaya_${docNum}';

  function loadScript(src){
    return new Promise(function(resolve, reject){
      var s = document.createElement('script');
      s.src = src; s.onload = resolve; s.onerror = reject;
      document.head.appendChild(s);
    });
  }

  function downloadBlob(blob, filename){
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click();
    document.body.removeChild(a);
    setTimeout(function(){ URL.revokeObjectURL(url); }, 1000);
  }

  var nakladnayaItems = ${csvRowsJson};
  var nakladnayaTotalQty = ${totalQty};
  var nakladnayaTotalAmount = ${totalAmount};
  var CSV_SEP = ';';

  function csvEscape(v){
    var s = String(v);
    if (s.indexOf(CSV_SEP) !== -1 || s.indexOf('"') !== -1 || s.indexOf('\\n') !== -1) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  }

  function fmtMoney(v){
    var r = Math.round(v);
    var sign = r < 0 ? '-' : '';
    var digits = Math.abs(r).toString();
    return sign + digits.replace(/\\B(?=(\\d{3})+(?!\\d))/g, ' ');
  }

  function buildExcelBlob(){
    var rows = [];
    rows.push([
      'Штрихкод','Наименование, характеристика','Количество ','Цена','% руч.'
    ].map(csvEscape).join(CSV_SEP));
    nakladnayaItems.forEach(function(it){
      rows.push([
        it.barcode, csvEscape(it.name), it.qty, fmtMoney(it.basePrice), it.discountPct
      ].join(CSV_SEP));
    });
    var csv = rows.join('\\r\\n');
    return new Blob(['\\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
  }

  async function buildPdfBlob(){
    if (!window.jspdf) {
      await loadScript('https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js');
      await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js');
    }
    var canvas = await html2canvas(document.body, { scale: 2 });
    var imgData = canvas.toDataURL('image/png');
    var pdf = new window.jspdf.jsPDF('p', 'mm', 'a4');
    var pageWidth = pdf.internal.pageSize.getWidth();
    var pageHeight = (canvas.height * pageWidth) / canvas.width;
    pdf.addImage(imgData, 'PNG', 0, 0, pageWidth, pageHeight);
    return pdf.output('blob');
  }

  var dlToggle = document.getElementById('btnDlToggle');
  var dlMenu = document.getElementById('dlMenu');
  dlToggle.onclick = function(e){
    e.stopPropagation();
    dlMenu.classList.toggle('open');
  };
  document.addEventListener('click', function(){ dlMenu.classList.remove('open'); });

  document.getElementById('btnXls').onclick = function(){
    dlMenu.classList.remove('open');
    downloadBlob(buildExcelBlob(), docName + '.csv');
  };

  document.getElementById('btnPdf').onclick = async function(){
    dlMenu.classList.remove('open');
    var btn = dlToggle; var prevText = btn.textContent;
    btn.disabled = true; btn.textContent = '⏳ Дайындалып жатыр...';
    try {
      var blob = await buildPdfBlob();
      downloadBlob(blob, docName + '.pdf');
    } catch(e) {
      alert('PDF жасау кезінде қате шықты. Интернет байланысын тексеріп көріңіз.');
    } finally {
      btn.disabled = false; btn.textContent = prevText;
    }
  };

  document.getElementById('btnShare').onclick = async function(){
    var btn = this; var prevText = btn.textContent;
    btn.disabled = true; btn.textContent = '⏳ Дайындалып жатыр...';
    try {
      var blob = await buildPdfBlob();
      var file = new File([blob], docName + '.pdf', { type: 'application/pdf' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: 'Накладная № ${docNum}' });
      } else {
        // Файлмен тікелей бөлісу қолдау көрсетілмейді (көбіне desktop браузерлерде) —
        // сондықтан PDF-ті бірден жүктеп аламыз, пайдаланушы оны қолмен бекітіп жібереді
        downloadBlob(blob, docName + '.pdf');
        if (navigator.share) {
          try {
            await navigator.share({ title: 'Накладная № ${docNum}', text: 'Накладная № ${docNum} — ${dist.company} (PDF файл жүктеліп алынды)' });
          } catch(shareErr) { /* пайдаланушы бас тартты — еленбейді */ }
        } else {
          alert('Бұл браузерде/құрылғыда файлмен тікелей бөлісу қолдау көрсетілмейді. PDF файл жүктеліп алынды — оны WhatsApp/Email арқылы қолмен бекітіп жіберуге болады.');
        }
      }
    } catch(e) {
      if (e && e.name !== 'AbortError') {
        alert('Бөлісу/жүктеу кезінде қате шықты. Интернет байланысын тексеріп, қайта көріңіз.');
      }
    } finally {
      btn.disabled = false; btn.textContent = prevText;
    }
  };
})();
</script>
</body></html>`;

    const win = window.open('', '_blank', 'width=960,height=720');
    if (win) { win.document.write(html); win.document.close(); }
  }

  deliverOrder(orderId: string): void {
    this.updateOrderStatus(orderId, 'delivered', 'Дистрибьютор тапсырысты алды');
  }

  private currentMonthKey(): string {
    return orderMonthKey(new Date().toISOString());
  }

  private todayDateKey(): string {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }
}
