import React, { useEffect, useState } from 'react';
import { Ban, ShieldCheck } from 'lucide-react';
import { Button } from '../../components/Button/Button';
import { useToastStore } from '../../stores/toastStore';
import { emailDomainService, type BlockedDomain } from '../../services/emailDomainService';
import { toAppError } from '../../services/errors';
import './BlockedDomains.css';

const SOURCE: Record<BlockedDomain['source'], string> = {
  admin: 'Blocked by admin',
  auto: 'Found to be temp mail',
  allowed: 'Allowed (unblocked)',
};

/**
 * Temp-mail domains the lists don't know yet: block one (by domain or by pasting an address on
 * it), see how many accounts already use it, or unblock a domain blocked by mistake.
 */
export const BlockedDomains: React.FC = () => {
  const addToast = useToastStore((s) => s.addToast);
  const [domains, setDomains] = useState<BlockedDomain[] | null>(null);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    emailDomainService.list().then((d) => alive && setDomains(d)).catch(() => alive && setDomains([]));
    return () => {
      alive = false;
    };
  }, [reload]);

  const block = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim()) return;
    setBusy('add');
    try {
      const { domain, accounts } = await emailDomainService.block(input.trim());
      addToast({ type: 'success', message: `${domain} is blocked.${accounts ? ` ${accounts} existing account${accounts === 1 ? '' : 's'} use it (no trial for them).` : ''}` });
      setInput('');
      setReload((n) => n + 1);
    } catch (err) {
      const e2 = toAppError(err);
      addToast({ type: 'error', message: Object.values(e2.fieldErrors)[0]?.[0] ?? e2.message });
    } finally {
      setBusy(null);
    }
  };

  const unblock = async (domain: string) => {
    setBusy(domain);
    try {
      await emailDomainService.unblock(domain);
      addToast({ type: 'success', message: `${domain} is allowed again.` });
      setReload((n) => n + 1);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="blocked-domains" aria-labelledby="blocked-domains-title">
      <h3 id="blocked-domains-title"><Ban size={18} aria-hidden="true" /> Blocked email domains</h3>
      <p className="page-subheading">
        Temp-mail sites keep opening new domains. Known ones are blocked automatically; block any new one here (type the domain or paste an address on it). Blocked domains can’t sign up with a password or get the free trial.
      </p>
      <form className="blocked-domains-form" onSubmit={(e) => void block(e)}>
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="e.g. epaiy.com or yeyal81514@epaiy.com" aria-label="Domain to block" maxLength={255} />
        <Button type="submit" variant="primary" size="sm" isLoading={busy === 'add'} disabled={!input.trim()}>Block domain</Button>
      </form>
      <ul className="blocked-domains-list">
        {domains?.length === 0 && <li className="admin-empty">No domains blocked here yet.</li>}
        {domains?.map((d) => (
          <li key={d.domain} className={d.source === 'allowed' ? 'is-allowed' : ''}>
            <div>
              <strong>{d.domain}</strong>
              <span>{SOURCE[d.source]}{d.by ? ` · ${d.by}` : ''} · {d.accounts} account{d.accounts === 1 ? '' : 's'}</span>
            </div>
            {d.source === 'allowed' ? (
              <Button size="sm" variant="ghost" startIcon={<Ban size={14} aria-hidden="true" />} isLoading={busy === d.domain} onClick={() => { setInput(d.domain); }}>Block again…</Button>
            ) : (
              <Button size="sm" variant="ghost" startIcon={<ShieldCheck size={14} aria-hidden="true" />} isLoading={busy === d.domain} onClick={() => void unblock(d.domain)}>Unblock</Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
};
