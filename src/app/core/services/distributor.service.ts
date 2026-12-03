import { Injectable, signal } from '@angular/core';
import { supabase } from '../supabase.client';
import { Distributor, DistributorStats } from '../models/distributor';

export interface CreateDistributorInput {
  company: string;
  city: string;
  discount: number;
  creditLimit: number;
  target: number;
  openingDebt: number;
  phone: string;
}

export function halfYearPeriod(date: Date): string {
  const half = date.getMonth() <= 5 ? 'H1' : 'H2';
  return `${date.getFullYear()}-${half}`;
}

export function periodLabel(period: string): string {
  return period.endsWith('H1') ? 'Қаңтар – Маусым' : 'Шілде – Желтоқсан';
}

export function missingTargetDistributorIds(distributorIds: number[], coveredIds: number[]): number[] {
  const covered = new Set(coveredIds);
  return distributorIds.filter((id) => !covered.has(id));
}

@Injectable({ providedIn: 'root' })
export class DistributorService {
  readonly distributors = signal<Distributor[]>([]);
  readonly stats = signal<DistributorStats[]>([]);
  readonly historicalGoalPayments = signal(new Map<number, number>());
  readonly openingDebts = signal<Map<number, number>>(new Map());

  async load(): Promise<void> {
    const [d, s, opening, historical] = await Promise.all([
      supabase.from('distributors').select('*').order('id'),
      supabase.from('distributor_stats').select('*').order('distributor_id'),
      supabase.rpc('current_month_opening_debts'),
      supabase.from('targets').select('distributor_id,historical_paid').eq('period', this.currentPeriod()),
    ]);
    if (!d.error && d.data) this.distributors.set(d.data as Distributor[]);
    if (!s.error && s.data) this.stats.set(s.data as DistributorStats[]);
    if (!historical.error && historical.data) {
      this.historicalGoalPayments.set(new Map(historical.data.map(row => [row.distributor_id, Number(row.historical_paid)])));
    }
    this.openingDebts.set(new Map((opening.error ? [] : opening.data ?? []).map((row: { distributor_id: number; amount: number }) => [row.distributor_id, Number(row.amount)])));
  }

  async setDiscount(id: number, discount: number): Promise<string | null> {
    const { error } = await supabase.from('distributors').update({ discount }).eq('id', id);
    if (error) return error.message;
    await this.load();
    return null;
  }

  /** Updates the limit and stores the difference from the calculated debt. */
  async updateFinancials(id: number, creditLimit: number, currentDebt: number, previousDebt: number): Promise<string | null> {
    const { data: distributor, error: readError } = await supabase
      .from('distributors')
      .select('debt_adjustment')
      .eq('id', id)
      .single();
    if (readError || !distributor) return readError?.message ?? 'Дистрибьютор табылмады';

    const difference = Math.round((currentDebt - previousDebt) * 100) / 100;
    const debtAdjustment = Number(distributor.debt_adjustment ?? 0) + difference;
    const { error } = await supabase
      .from('distributors')
      .update({ credit_limit: creditLimit, debt_adjustment: debtAdjustment })
      .eq('id', id);
    if (error) return error.message;

    await this.load();
    return null;
  }

  async setTarget(distributorId: number, period: string, amount: number, historicalPaid: number): Promise<string | null> {
    const { error } = await supabase
      .from('targets')
      .upsert({ distributor_id: distributorId, period, amount, historical_paid: historicalPaid }, { onConflict: 'distributor_id,period' });
    if (error) return error.message;
    await this.load();
    return null;
  }

  async ensureCurrentPeriodTargets(): Promise<string | null> {
    const period = this.currentPeriod();
    const { data: existing, error: existingError } = await supabase
      .from('targets')
      .select('distributor_id')
      .eq('period', period);
    if (existingError) return existingError.message;

    const coveredIds = (existing ?? []).map((row) => row.distributor_id as number);
    const allIds = this.distributors().map((d) => d.id);
    const missingIds = missingTargetDistributorIds(allIds, coveredIds);
    if (missingIds.length === 0) return null;

    const { error: insertError } = await supabase
      .from('targets')
      .insert(missingIds.map((id) => ({ distributor_id: id, period, amount: 0 })));
    if (insertError) return insertError.message;

    await this.load();
    return null;
  }

  async deleteIfEmpty(id: number): Promise<string | null> {
    const relatedChecks = await Promise.all([
      this.hasRelatedRows('orders', id),
      this.hasRelatedRows('payments', id),
      this.hasRelatedRows('messages', id),
      this.hasRelatedRows('profiles', id),
    ]);

    const failedCheck = relatedChecks.find((result) => typeof result === 'string');
    if (typeof failedCheck === 'string') return failedCheck;

    if (relatedChecks.some(Boolean)) {
      return 'Связанные записи бар, удалить нельзя';
    }

    const { error } = await supabase.from('distributors').delete().eq('id', id);
    if (error) return this.isRelationError(error.message) ? 'Связанные записи бар, удалить нельзя' : error.message;
    await this.load();
    return null;
  }

  async createWithOpeningBalance(input: CreateDistributorInput): Promise<number | string> {
    const { data: existing, error: existingError } = await supabase
      .from('distributors')
      .select('id')
      .eq('company', input.company)
      .eq('city', input.city)
      .maybeSingle();
    if (existingError) return existingError.message;
    if (existing?.id) return 'Дистрибьютор осындай компания және қала бойынша бұрыннан бар';

    const { data: distributor, error: distributorError } = await supabase
      .from('distributors').insert({
        company: input.company,
        city: input.city,
        discount: input.discount,
        credit_limit: input.creditLimit,
        phone: input.phone,
      })
      .select('id')
      .single();
    if (distributorError || !distributor) return distributorError?.message ?? 'distributor insert failed';

    const distributorId = Number(distributor.id);
    const { error: targetError } = await supabase
      .from('targets').upsert({
        distributor_id: distributorId,
        period: this.currentPeriod(),
        amount: input.target,
      }, { onConflict: 'distributor_id,period' });
    if (targetError) return targetError.message;

    if (input.openingDebt > 0) {
      const productId = await this.ensureOpeningBalanceProduct();
      if (typeof productId === 'string') return productId;

      const { data: order, error: orderError } = await supabase
        .from('orders').insert({
          distributor_id: distributorId,
          status: 'confirmed',
          created_at: new Date().toISOString(),
        })
        .select('id')
        .single();
      if (orderError || !order) return orderError?.message ?? 'opening debt order insert failed';

      const { error: itemError } = await supabase.from('order_items').insert({
        order_id: order.id,
        product_id: productId,
        qty: input.openingDebt,
        unit_price: 1,
        discount: 0,
      });
      if (itemError) return itemError.message;
    }

    await this.load();
    return distributorId;
  }

  currentPeriod(): string {
    return halfYearPeriod(new Date());
  }

  private async hasRelatedRows(
    table: 'orders' | 'payments' | 'messages' | 'profiles',
    distributorId: number,
  ): Promise<boolean | string> {
    const { count, error } = await supabase
      .from(table)
      .select('id', { count: 'exact', head: true })
      .eq('distributor_id', distributorId);
    if (error) return error.message;
    return (count ?? 0) > 0;
  }

  private isRelationError(message: string): boolean {
    return message.includes('foreign key') || message.includes('violates') || message.includes('referenced');
  }

  private async ensureOpeningBalanceProduct(): Promise<number | string> {
    const { data: existing, error: selectError } = await supabase
      .from('products')
      .select('id')
      .eq('barcode', 'OPENING-BALANCE')
      .maybeSingle();
    if (selectError) return selectError.message;
    if (existing?.id) return Number(existing.id);

    const { data: created, error: insertError } = await supabase
      .from('products')
      .insert({
        name: 'Бастапқы сальдо (opening balance)',
        barcode: 'OPENING-BALANCE',
        publisher: 'system',
        category: 'system',
        base_price: 1,
      })
      .select('id')
      .single();
    if (insertError || !created) return insertError?.message ?? 'opening balance product insert failed';
    return Number(created.id);
  }
}
