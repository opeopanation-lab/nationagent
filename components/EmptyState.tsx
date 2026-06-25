import { LucideIcon } from "lucide-react";
export function EmptyState({ icon: Icon, title, hint, action }: { icon: LucideIcon; title: string; hint?: string; action?: React.ReactNode }) {
  return (
    <div className="card p-10 text-center flex flex-col items-center gap-3 animate-fade-in">
      <div className="w-12 h-12 rounded-xl bg-panel2 border border-border grid place-items-center text-muted"><Icon className="w-6 h-6" /></div>
      <div className="text-lg font-medium">{title}</div>
      {hint && <p className="text-sm text-muted max-w-md">{hint}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
