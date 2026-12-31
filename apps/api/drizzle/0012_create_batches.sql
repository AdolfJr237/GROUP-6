CREATE TABLE "batches" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"business_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"batch_code" text NOT NULL,
	"quantity_received" integer NOT NULL,
	"quantity_remaining" integer NOT NULL,
	"unit_cost" bigint NOT NULL,
	"received_date" date NOT NULL,
	"expiry_date" date,
	"supplier_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "batches_business_id_id_unique" UNIQUE("business_id","id"),
	CONSTRAINT "batches_quantity_received_positive" CHECK (quantity_received > 0),
	CONSTRAINT "batches_quantity_remaining_non_negative" CHECK (quantity_remaining >= 0),
	CONSTRAINT "batches_unit_cost_non_negative" CHECK (unit_cost >= 0),
	CONSTRAINT "batches_expiry_date_not_before_received_date" CHECK (expiry_date is null or expiry_date >= received_date)
);
--> statement-breakpoint
ALTER TABLE "batches" ADD CONSTRAINT "batches_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "batches" ADD CONSTRAINT "batches_business_id_product_id_products_fk" FOREIGN KEY ("business_id","product_id") REFERENCES "public"."products"("business_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "batches" ADD CONSTRAINT "batches_business_id_supplier_id_suppliers_fk" FOREIGN KEY ("business_id","supplier_id") REFERENCES "public"."suppliers"("business_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "batches_business_id_product_id_batch_code_unique" ON "batches" USING btree ("business_id","product_id",lower("batch_code"));--> statement-breakpoint
CREATE INDEX "batches_business_id_product_id_expiry_date_index" ON "batches" USING btree ("business_id","product_id","expiry_date");--> statement-breakpoint
CREATE INDEX "batches_business_id_expiry_date_index" ON "batches" USING btree ("business_id","expiry_date");--> statement-breakpoint
CREATE INDEX "batches_business_id_supplier_id_index" ON "batches" USING btree ("business_id","supplier_id");