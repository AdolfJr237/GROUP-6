import {
  categories,
  DEFAULT_LEAD_TIME_DAYS,
  products,
  suppliers,
  units,
} from '../database/schema/index.js';
import { onHand } from '../stock/stock-levels.js';
import type { LeadTimeSource, Product } from './index.js';

// Read with the unit joined and the category and supplier left joined, each on the product's business,
// and onHand summed from the product's batches in the same statement.
export const productColumns = {
  id: products.id,
  sku: products.sku,
  name: products.name,
  description: products.description,
  categoryId: products.categoryId,
  categoryName: categories.name,
  unitId: products.unitId,
  unitName: units.name,
  unitAbbreviation: units.abbreviation,
  sellingPrice: products.sellingPrice,
  costPrice: products.costPrice,
  preferredSupplierId: products.preferredSupplierId,
  preferredSupplierName: suppliers.name,
  ownLeadTimeDays: products.leadTimeDays,
  supplierLeadTimeDays: suppliers.leadTimeDays,
  tracksExpiry: products.tracksExpiry,
  shelfLifeDays: products.shelfLifeDays,
  reorderLevel: products.reorderLevel,
  onHand,
  isActive: products.isActive,
  createdAt: products.createdAt,
  updatedAt: products.updatedAt,
};

export interface ProductRow {
  id: string;
  sku: string;
  name: string;
  description: string;
  categoryId: string | null;
  categoryName: string | null;
  unitId: string;
  unitName: string;
  unitAbbreviation: string;
  sellingPrice: number;
  costPrice: number;
  preferredSupplierId: string | null;
  preferredSupplierName: string | null;
  ownLeadTimeDays: number | null;
  supplierLeadTimeDays: number | null;
  tracksExpiry: boolean;
  shelfLifeDays: number;
  reorderLevel: number;
  onHand: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

interface LeadTime {
  leadTimeDays: number;
  leadTimeSource: LeadTimeSource;
}

// The supplier's lead time column is not null, so null here means the product has no supplier.
export function leadTimeInForce(own: number | null, supplier: number | null): LeadTime {
  if (own !== null) return { leadTimeDays: own, leadTimeSource: 'product' };
  if (supplier !== null) return { leadTimeDays: supplier, leadTimeSource: 'supplier' };
  return { leadTimeDays: DEFAULT_LEAD_TIME_DAYS, leadTimeSource: 'default' };
}

export function toProduct(row: ProductRow): Product {
  return {
    id: row.id,
    sku: row.sku,
    name: row.name,
    description: row.description,
    categoryId: row.categoryId ?? '',
    categoryName: row.categoryName ?? '',
    unitId: row.unitId,
    unitName: row.unitName,
    unitAbbreviation: row.unitAbbreviation,
    sellingPrice: row.sellingPrice,
    costPrice: row.costPrice,
    preferredSupplierId: row.preferredSupplierId ?? '',
    preferredSupplierName: row.preferredSupplierName ?? '',
    ...leadTimeInForce(row.ownLeadTimeDays, row.supplierLeadTimeDays),
    tracksExpiry: row.tracksExpiry,
    shelfLifeDays: row.shelfLifeDays,
    reorderLevel: row.reorderLevel,
    onHand: row.onHand,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
