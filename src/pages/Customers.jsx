import React, { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Plus, Upload, Search } from "lucide-react";
import CustomerFormDialog from "@/components/customers/CustomerFormDialog";
import CustomerPricingDialog from "@/components/customers/CustomerPricingDialog";
import CustomersTable from "@/components/customers/CustomersTable";
import ImportCustomersDialog from "@/components/customers/ImportCustomersDialog";

export default function Customers() {
  const queryClient = useQueryClient();
  const [formOpen, setFormOpen] = useState(false);
  const [pricingOpen, setPricingOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [selected, setSelected] = useState(null);

  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setTerm(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search]);

  const { data: customers = [], isLoading } = useQuery({
    queryKey: ["customers", term],
    queryFn: () => {
      if (!term) return base44.entities.Customer.list("-created_date");
      const rx = { $regex: term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
      return base44.entities.Customer.filter(
        { $or: ["name", "contact_name", "email", "phone", "address", "city", "state"].map(f => ({ [f]: rx })) },
        "name"
      );
    },
    placeholderData: keepPreviousData,
  });

  const deleteMutation = useMutation({
    mutationFn: (id) => base44.entities.Customer.delete(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["customers"] }),
  });

  const handleEdit = (c) => { setSelected(c); setFormOpen(true); };
  const handlePricing = (c) => { setSelected(c); setPricingOpen(true); };
  const handleNew = () => { setSelected(null); setFormOpen(true); };
  const handleClose = () => { setFormOpen(false); setSelected(null); };
  const handlePricingClose = () => { setPricingOpen(false); setSelected(null); };

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Customers</h1>
          <p className="text-muted-foreground text-sm mt-1">Manage customers and their product pricing</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setImportOpen(true)}>
            <Upload className="w-4 h-4 mr-2" /> Import
          </Button>
          <Button onClick={handleNew}>
            <Plus className="w-4 h-4 mr-2" /> New Customer
          </Button>
        </div>
      </div>

      <div className="relative mb-4 max-w-sm">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search customers..."
          className="pl-9"
        />
      </div>

      <CustomersTable
        searching={!!term}
        customers={customers}
        isLoading={isLoading}
        onEdit={handleEdit}
        onPricing={handlePricing}
        onDelete={(id) => deleteMutation.mutate(id)}
      />

      <CustomerFormDialog
        open={formOpen}
        customer={selected}
        onClose={handleClose}
        onSaved={() => { queryClient.invalidateQueries({ queryKey: ["customers"] }); handleClose(); }}
      />

      <ImportCustomersDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={() => { queryClient.invalidateQueries({ queryKey: ["customers"] }); setImportOpen(false); }}
      />

      {selected && (
        <CustomerPricingDialog
          open={pricingOpen}
          customer={selected}
          onClose={handlePricingClose}
        />
      )}
    </div>
  );
}