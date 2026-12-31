import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, sql } from 'drizzle-orm';
import { findBatch } from '../batches/batch-row.js';
import type { Batch } from '../batches/index.js';
import { AppException, type ErrorDetail } from '../common/errors/index.js';
import { businessToday } from '../database/business-today.js';
import { isUniqueViolation } from '../database/database-errors.js';
import type { Database, Transaction } from '../database/database.types.js';
import { batches, products, stockMovements, suppliers } from '../database/schema/index.js';
import type { CreateReceiptBody } from './index.js';
import { expiryFor, generateBatchCode } from './receipt-rules.js';

const BATCH_CODE_UNIQUE = 'batches_business_id_product_id_batch_code_unique';
const MAX_CODE_ATTEMPTS = 3;

const PRODUCT_MESSAGE = 'Must be an active product of your business';
const SUPPLIER_MESSAGE = 'Must be an active supplier of your business';
const FUTURE_MESSAGE = 'Must not be in the future';

type BatchValues = Omit<
  typeof batches.$inferInsert,
  'id' | 'batchCode' | 'createdAt' | 'updatedAt'
>;

interface ReceivedProduct {
  costPrice: number;
  tracksExpiry: boolean;
  shelfLifeDays: number;
  preferredSupplierId: string | null;
}

@Injectable()
export class ReceivingService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  // Given a tx, it writes inside it, so the receipt commits or rolls back with the caller's other writes.
  async receive(
    businessId: string,
    userId: string,
    receipt: CreateReceiptBody,
    tx?: Transaction,
  ): Promise<Batch> {
    if (tx) {
      return this.write(tx, businessId, userId, receipt);
    }
    return this.db.transaction((own) => this.write(own, businessId, userId, receipt));
  }

  private async write(
    tx: Transaction,
    businessId: string,
    userId: string,
    receipt: CreateReceiptBody,
  ): Promise<Batch> {
    const values = await this.resolve(tx, businessId, receipt);
    const sentCode = receipt.batchCode === '' ? undefined : receipt.batchCode;
    const batchId = await this.insertBatch(tx, values, sentCode);
    await tx.insert(stockMovements).values({
      businessId,
      productId: values.productId,
      batchId,
      type: 'receipt',
      quantity: values.quantityReceived,
      userId,
    });
    return findBatch(tx, businessId, batchId);
  }

  // Applies the defaults and checks the receipt against the stored product, supplier and today.
  private async resolve(
    tx: Transaction,
    businessId: string,
    receipt: CreateReceiptBody,
  ): Promise<BatchValues> {
    const today = await this.today(tx, businessId);
    const receivedDate = receipt.receivedDate ?? today;
    const product = await this.lockProduct(tx, businessId, receipt.productId);
    const supplierId = await this.supplierFor(
      tx,
      businessId,
      receipt.supplierId,
      product?.preferredSupplierId ?? null,
    );
    const expiry = product ? expiryFor(product, receipt.expiryDate, receivedDate) : undefined;

    const details: ErrorDetail[] = [];
    if (!product) details.push({ field: 'productId', message: PRODUCT_MESSAGE });
    if (receivedDate > today) details.push({ field: 'receivedDate', message: FUTURE_MESSAGE });
    if (expiry && 'message' in expiry) {
      details.push({ field: 'expiryDate', message: expiry.message });
    }
    if (supplierId === undefined) details.push({ field: 'supplierId', message: SUPPLIER_MESSAGE });
    if (
      !product ||
      !expiry ||
      'message' in expiry ||
      supplierId === undefined ||
      details.length > 0
    ) {
      throw new AppException('E_VALIDATION', { details });
    }

    return {
      businessId,
      productId: receipt.productId,
      quantityReceived: receipt.quantity,
      quantityRemaining: receipt.quantity,
      unitCost: receipt.unitCost ?? product.costPrice,
      receivedDate,
      expiryDate: expiry.expiryDate,
      supplierId,
    };
  }

  private async today(tx: Transaction, businessId: string): Promise<string> {
    const { rows } = await tx.execute<{ today: string | null }>(
      sql`select ${businessToday(businessId)} as today`,
    );
    const today = rows[0]?.today;
    if (!today) {
      throw new Error(`No business ${businessId} to read today for`);
    }
    return today;
  }

  // FOR SHARE, so a deactivate or a unit change of the product at the same moment waits for this receipt or is seen by it.
  private async lockProduct(
    tx: Transaction,
    businessId: string,
    id: string,
  ): Promise<ReceivedProduct | undefined> {
    const [found] = await tx
      .select({
        costPrice: products.costPrice,
        tracksExpiry: products.tracksExpiry,
        shelfLifeDays: products.shelfLifeDays,
        preferredSupplierId: products.preferredSupplierId,
      })
      .from(products)
      .where(
        and(eq(products.id, id), eq(products.businessId, businessId), eq(products.isActive, true)),
      )
      .for('share');
    return found;
  }

  private async isActiveSupplier(
    tx: Transaction,
    businessId: string,
    id: string,
  ): Promise<boolean> {
    const [found] = await tx
      .select({ id: suppliers.id })
      .from(suppliers)
      .where(
        and(
          eq(suppliers.id, id),
          eq(suppliers.businessId, businessId),
          eq(suppliers.isActive, true),
        ),
      )
      .for('share');
    return found !== undefined;
  }

  // null means no supplier; undefined means the supplier sent is not an active one of the business.
  private async supplierFor(
    tx: Transaction,
    businessId: string,
    sent: string | undefined,
    preferred: string | null,
  ): Promise<string | null | undefined> {
    if (sent === '') return null;
    if (sent === undefined) {
      if (preferred === null) return null;
      return (await this.isActiveSupplier(tx, businessId, preferred)) ? preferred : null;
    }
    return (await this.isActiveSupplier(tx, businessId, sent)) ? sent : undefined;
  }

  // The savepoint keeps the transaction usable after the unique index refuses a code, so a generated one can be retried.
  private async insertBatch(
    tx: Transaction,
    values: BatchValues,
    sentCode: string | undefined,
    attempt = 1,
  ): Promise<string> {
    const batchCode = sentCode ?? generateBatchCode(values.receivedDate);
    try {
      const [created] = await tx.transaction((savepoint) =>
        savepoint
          .insert(batches)
          .values({ ...values, batchCode })
          .returning({ id: batches.id }),
      );
      if (!created) {
        throw new Error('Inserting the batch returned no row');
      }
      return created.id;
    } catch (error) {
      if (!isUniqueViolation(error, BATCH_CODE_UNIQUE)) throw error;
      if (sentCode !== undefined) throw new AppException('E_BATCH_CODE_TAKEN');
      if (attempt >= MAX_CODE_ATTEMPTS) throw error;
      return this.insertBatch(tx, values, sentCode, attempt + 1);
    }
  }
}
