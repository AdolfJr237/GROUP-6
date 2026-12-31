import { products, units } from '../database/schema/index.js';
import type { StockItem } from './index.js';
import { isLowStock, nearestExpiry, onHand, stockValue } from './stock-levels.js';

// Read with the unit joined on the product's business.
export const stockColumns = {
  productId: products.id,
  sku: products.sku,
  name: products.name,
  unitAbbreviation: units.abbreviation,
  reorderLevel: products.reorderLevel,
  onHand,
  nearestExpiry,
  stockValue,
  isLowStock,
};

export interface StockRow {
  productId: string;
  sku: string;
  name: string;
  unitAbbreviation: string;
  reorderLevel: number;
  onHand: number;
  nearestExpiry: string | null;
  stockValue: number;
  isLowStock: boolean;
}

export function toStockItem(row: StockRow): StockItem {
  return {
    productId: row.productId,
    sku: row.sku,
    name: row.name,
    unitAbbreviation: row.unitAbbreviation,
    reorderLevel: row.reorderLevel,
    onHand: row.onHand,
    nearestExpiry: row.nearestExpiry ?? '',
    stockValue: row.stockValue,
    isLowStock: row.isLowStock,
  };
}
