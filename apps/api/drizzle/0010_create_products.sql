CREATE TABLE "products" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"business_id" uuid NOT NULL,
	"sku" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"category_id" uuid,
	"unit_id" uuid NOT NULL,
	"selling_price" bigint NOT NULL,
	"cost_price" bigint DEFAULT 0 NOT NULL,
	"preferred_supplier_id" uuid,
	"lead_time_days" integer,
	"tracks_expiry" boolean DEFAULT false NOT NULL,
	"shelf_life_days" integer DEFAULT 0 NOT NULL,
	"reorder_level" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "products_selling_price_non_negative" CHECK (selling_price >= 0),
	CONSTRAINT "products_cost_price_non_negative" CHECK (cost_price >= 0),
	CONSTRAINT "products_reorder_level_non_negative" CHECK (reorder_level >= 0),
	CONSTRAINT "products_shelf_life_days_range" CHECK (shelf_life_days between 0 and 3650),
	CONSTRAINT "products_lead_time_days_range" CHECK (lead_time_days is null or lead_time_days between 0 and 365)
);
--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_business_id_unit_id_units_fk" FOREIGN KEY ("business_id","unit_id") REFERENCES "public"."units"("business_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_business_id_category_id_categories_fk" FOREIGN KEY ("business_id","category_id") REFERENCES "public"."categories"("business_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_business_id_preferred_supplier_id_suppliers_fk" FOREIGN KEY ("business_id","preferred_supplier_id") REFERENCES "public"."suppliers"("business_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "products_business_id_sku_unique" ON "products" USING btree ("business_id",lower("sku"));--> statement-breakpoint
CREATE INDEX "products_business_id_category_id_index" ON "products" USING btree ("business_id","category_id");--> statement-breakpoint
CREATE INDEX "products_business_id_unit_id_index" ON "products" USING btree ("business_id","unit_id");--> statement-breakpoint
CREATE INDEX "products_business_id_preferred_supplier_id_index" ON "products" USING btree ("business_id","preferred_supplier_id");