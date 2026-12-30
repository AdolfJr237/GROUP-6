import { categories } from '../database/schema/index.js';
import type { Category } from './index.js';

export const categoryColumns = {
  id: categories.id,
  name: categories.name,
  isActive: categories.isActive,
  createdAt: categories.createdAt,
  updatedAt: categories.updatedAt,
};

export interface CategoryRow extends Omit<Category, 'createdAt' | 'updatedAt'> {
  createdAt: Date;
  updatedAt: Date;
}

export function toCategory({ createdAt, updatedAt, ...category }: CategoryRow): Category {
  return { ...category, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString() };
}
