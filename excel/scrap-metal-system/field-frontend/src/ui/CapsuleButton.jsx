// Capsule button (C artboards): radius = height / 2. `icon` is an element placed before the label.
export function CapsuleButton({ variant = 'plain', size = 56, icon, className = '', children, ...props }) {
  return <button type="button" {...props} className={`c-capsule${icon ? ' c-has-icon' : ''}${className ? ` ${className}` : ''}`} data-variant={variant} data-size={String(size)}>
    {icon}{children != null && <span>{children}</span>}
  </button>;
}
