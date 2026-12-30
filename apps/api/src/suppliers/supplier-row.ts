import { suppliers } from '../database/schema/index.js';
import type { Supplier } from './index.js';

export const supplierColumns = {
  id: suppliers.id,
  name: suppliers.name,
  contactName: suppliers.contactName,
  phone: suppliers.phone,
  email: suppliers.email,
  address: suppliers.address,
  leadTimeDays: suppliers.leadTimeDays,
  notes: suppliers.notes,
  isActive: suppliers.isActive,
  createdAt: suppliers.createdAt,
  updatedAt: suppliers.updatedAt,
};

export interface SupplierRow extends Omit<Supplier, 'createdAt' | 'updatedAt'> {
  createdAt: Date;
  updatedAt: Date;
}

export function toSupplier({ createdAt, updatedAt, ...supplier }: SupplierRow): Supplier {
  return { ...supplier, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString() };
}
