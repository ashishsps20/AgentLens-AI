import { cn } from '@/lib/utils';

export function Button({ className, variant = 'secondary', type = 'button', ...props }) {
  return (
    <button
      data-slot="button"
      data-variant={variant}
      className={cn('btn', variant, className)}
      type={type}
      {...props}
    />
  );
}
