import './StatCard.css';

export default function StatCard({ title, value, change, icon: Icon, colorClass = 'accent', className = '' }) {
  return (
    <div className={`glass-card stat-card glow-${colorClass} ${className}`}>
      <div className="stat-card-header">
        <span className="stat-title">{title}</span>
        <div className={`stat-icon-wrapper color-${colorClass}`} aria-hidden="true">
          {Icon && <Icon size={20} />}
        </div>
      </div>

      <div className="stat-card-body">
        <h3 className={`stat-value text-${colorClass}`}>{value ?? '—'}</h3>
      </div>

      {change && (
        <div className="stat-card-footer">
          <span className={`stat-change ${change.startsWith('+') ? 'positive' : 'neutral'}`}>
            {change}
          </span>
        </div>
      )}
    </div>
  );
}
