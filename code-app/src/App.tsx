import { useCallback, useEffect, useRef, useState } from 'react';
import { getContext } from '@microsoft/power-apps/app';
import './App.css';
import './workspaces.css';
import { loadAppConfig, loadWorkspace } from './dataverse';
import { IconMoon, IconRefresh, IconSun, MicrosoftLogo, MicrosoftWordmark } from './icons';
import { useTheme } from './theme';
import { Detail } from './components/Detail';
import { Overview } from './components/Overview';
import { Submitter } from './components/Submitter';
import type { AppConfig, UseCaseRecord } from './domain';
import { ValueWorkspace } from './v2/ValueWorkspace';
import { Glyph, type GlyphName } from './v2/Icons';
import { isDemo } from './v2/demoScope';
import type { DomainAccess } from './v2/access';
import { loadAccess } from './v2/accessData';
import { ProductSettings } from './v2/ProductSettings';
import { GUID } from './v2/data';
import { ConnectorCatalog, SecurityDashboard } from './v2/ConnectorWorkspace';
import { GuidedReviewCase, ReviewWorkspace, type ReviewDomain } from './v2/GuidedReview';
import { primeGuidedWorkspace } from './v2/guidedData';
import { AllUseCases, MyReviews } from './v2/redesign/ReviewLists';
import { requestPane } from './v2/redesign/deepLink';
import { reviewTeams, workFor } from './v2/redesign/workQueue';
import { current as workspace } from './v2/workspaceStore';
import type { AssessmentDomain } from './v2/assessmentModel';
import './v2/studioTheme.css';
import './v2/guided.css';
import './v2/redesign/caseTable.css';

type Area = 'reviewer' | 'submitter';
type View = 'reviews' | 'cases' | 'overview' | 'matrix' | 'inbox' | 'detail' | 'value' | 'finance-review' | 'settings' | 'security' | 'security-dashboard' | 'catalog';
type ListView = 'reviews' | 'cases';
const INSIGHT_VIEWS: View[] = ['overview', 'matrix', 'value', 'security-dashboard'];
const NAV_KEY = 'aucs-nav-collapsed';

const EMPTY_CONFIG: AppConfig = { intakeAgentUrl: '', toolGuideUrl: '', creditsGuideUrl: '' };

export default function App() {
  const { theme, toggle } = useTheme();
  const [records, setRecords] = useState<UseCaseRecord[]>([]);
  const [config, setConfig] = useState<AppConfig>(EMPTY_CONFIG);
  const [email, setEmail] = useState('');
  const [area, setArea] = useState<Area>('reviewer');
  const [view, setView] = useState<View>('reviews');
  const [listView, setListView] = useState<ListView>('reviews');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [lifecycleDirty, setLifecycleDirty] = useState(false);
  const hasUnsaved = dirty || lifecycleDirty;
  const [access, setAccess] = useState<DomainAccess | null>(null);
  const accessRef = useRef<DomainAccess | null>(null);
  const [catalogPendingOnly, setCatalogPendingOnly] = useState(false);
  const [catalogScope, setCatalogScope] = useState<'all' | 'operational' | 'illustrative'>('all');
  const home = (value: DomainAccess): View => reviewTeams(value).length ? 'reviews' : 'cases';

  function navigate(next: View, id: string | null = null) {
    if (!access || (((next === 'value' || next === 'finance-review') && !access.financeRead) || ((next === 'security' || next === 'security-dashboard') && !access.securityRead) || (next === 'catalog' && !access.platformRead && !access.securityRead) || ((next === 'overview' || next === 'matrix') && !access.portfolioRead) || (next === 'settings' && !access.productAdmin && !access.financeSettings))) return false;
    if (hasUnsaved && !window.confirm('Discard unsaved entries before leaving this workspace?')) return false;
    setDirty(false); setLifecycleDirty(false);
    setSelectedId(id);
    setView(next);
    if (next === 'reviews' || next === 'cases') { setListView(next); setArea('reviewer'); }
    return true;
  }
  const backToList = () => { navigate(listView); };
  const backLabel = listView === 'reviews' ? 'My reviews' : 'All use cases';
  useEffect(() => {
    function protect(event: BeforeUnloadEvent) { if (hasUnsaved) event.preventDefault(); }
    window.addEventListener('beforeunload', protect);
    return () => window.removeEventListener('beforeunload', protect);
  }, [hasUnsaved]);

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const [effectiveAccess, context] = await Promise.all([accessRef.current ? Promise.resolve(accessRef.current) : loadAccess(), getContext()]);
      if (!context.user.userPrincipalName) throw new Error('Power Apps did not provide a signed-in identity.');
      const [loadedRecords, loadedConfig] = await Promise.all([
        loadWorkspace(effectiveAccess),
        loadAppConfig(),
      ]);
      await primeGuidedWorkspace(effectiveAccess, loadedRecords);
      if (!accessRef.current) {
        const requestedWorkspace = context.app.queryParams.workspace;
        const requestedId = context.app.queryParams.record;
        requestPane(context.app.queryParams.pane);
        const deepView = requestedWorkspace === 'finance' && effectiveAccess.financeRead ? 'finance-review' : requestedWorkspace === 'security' && effectiveAccess.securityRead ? 'security' : requestedWorkspace === 'platform' ? 'detail' : null;
        setView(deepView ?? home(effectiveAccess));
        setListView(reviewTeams(effectiveAccess).length ? 'reviews' : 'cases');
        if (deepView && typeof requestedId === 'string' && GUID.test(requestedId)) setSelectedId(requestedId);
      }
      accessRef.current = effectiveAccess;
      setAccess(effectiveAccess);
      setRecords(loadedRecords);
      setConfig(loadedConfig);
      setEmail(context.user.userPrincipalName);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong while loading Dataverse data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(refresh);
  }, [refresh]);

  const selected = records.find((record) => record.id === selectedId) ?? null;

  function open(record: UseCaseRecord) {
    navigate(area === 'submitter' || access?.platformRead ? 'detail' : access?.financeRead ? 'finance-review' : 'security', record.id);
  }
  function openById(id: string, domain: AssessmentDomain | null = null) {
    if (domain === 'security') { navigate('security', id); return; }
    if (domain === 'finance') { navigate('finance-review', id); return; }
    if (domain === 'platform' || domain === 'decision') { navigate('detail', id); return; }
    const record = records.find(row => row.id === id);
    if (record) open(record);
  }
  function openDomain(domain: ReviewDomain, id: string) { navigate(domain === 'platform' ? 'detail' : domain === 'finance' ? 'finance-review' : 'security', id); }

  function switchArea(next: Area) {
    if (hasUnsaved && !window.confirm('Discard unsaved entries before changing area?')) return;
    setDirty(false); setLifecycleDirty(false);
    setArea(next);
    setView(next === 'reviewer' && access ? home(access) : 'inbox');
    setSelectedId(null);
  }
  const insightTabs = access ? ([
    access.portfolioRead && { view: 'overview' as View, label: 'Portfolio' },
    access.financeRead && { view: 'value' as View, label: 'Value & ROI' },
    access.securityRead && { view: 'security-dashboard' as View, label: 'Security' },
  ].filter(Boolean) as { view: View; label: string }[]) : [];
  const readyCount = access ? records.filter(record => workFor(workspace().snapshots[record.id], reviewTeams(access), record.status).bucket === 'action').length : 0;
  const [navCollapsed, setNavCollapsedState] = useState(() => { try { return window.localStorage.getItem(NAV_KEY) === '1'; } catch { return false; } });
  function setNavCollapsed(value: boolean) { setNavCollapsedState(value); try { window.localStorage.setItem(NAV_KEY, value ? '1' : '0'); } catch { /* storage unavailable: the choice applies to this session only */ } }
  const navItem = (active: boolean, icon: GlyphName, label: string, onClick: () => void, badge = 0) => <button key={label} className={active ? 'nav active' : 'nav'} type="button" title={label} aria-label={navCollapsed ? (badge ? `${label}, ${badge} ready for you` : label) : undefined} aria-current={active ? 'page' : undefined} onClick={onClick}><Glyph name={icon} /><span className="nav-label">{label}</span>{badge > 0 && <span className="cs-navbadge" aria-hidden={navCollapsed}>{badge}</span>}</button>;
  const insightsBar = (active: View) => <div className="cs-tabs cs-insights-tabs" role="tablist" aria-label="Insights">{insightTabs.map(tab => <button key={tab.view} type="button" role="tab" aria-selected={tab.view === active || (tab.view === 'overview' && active === 'matrix')} onClick={() => navigate(tab.view)}>{tab.label}</button>)}</div>;

  const main = loading ? (
    <div className="loading">
      <span className="spinner" />
      Loading use cases…
    </div>
  ) : error ? (
    <section className="panel error">
      <h2>Could not load the workspace</h2>
      <p>{error}</p>
      <button className="btn" type="button" onClick={() => void refresh()}>
        Try again
      </button>
    </section>
  ) : !access ? (
    <section className="panel error"><h2>Domain access unavailable</h2><p>Refresh to verify your effective Dataverse privileges. No access has been guessed.</p></section>
  ) : area === 'reviewer' && view === 'settings' && (access.productAdmin || access.financeSettings) ? (
    <ProductSettings access={access} records={records} email={email} refreshed={refresh} dirtyChanged={setDirty} />
  ) : area === 'reviewer' && view === 'reviews' ? (
    <MyReviews records={records} access={access} open={openById} />
  ) : area === 'reviewer' && (view === 'cases' || view === 'inbox') ? (
    <AllUseCases records={records} open={id => openById(id)} />
  ) : area === 'reviewer' && view === 'value' && access.financeRead ? (
    <>{insightsBar('value')}<ValueWorkspace key={`${view}-${selectedId ?? 'all'}`} records={records} access={access} initialId={selectedId} initialDataset={records.some(record => isDemo(record.portfolioCohort)) ? 'demo' : 'all'} refreshed={refresh} dirtyChanged={setDirty} openSecurity={id => { navigate('security', id); }} openPlatform={id => { navigate('detail', id); }} openReviewCase={id => { navigate('finance-review', id); }} /></>
  ) : area === 'reviewer' && view === 'finance-review' && access.financeRead ? (
    <ReviewWorkspace key="finance" domain="finance" selectedId={selectedId} records={records} access={access} config={config} refreshed={refresh} dirtyChanged={setDirty} openCase={id => { navigate('finance-review', id); }} back={backToList} backLabel={backLabel} openDomain={openDomain} />
  ) : area === 'reviewer' && view === 'security-dashboard' ? (
    <>{insightsBar('security-dashboard')}<SecurityDashboard records={records} openCase={id => { navigate('security', id); }} openCatalog={(pendingOnly, scope) => { if (navigate('catalog')) { setCatalogPendingOnly(pendingOnly === true); setCatalogScope(scope ?? 'all'); } }} /></>
  ) : area === 'reviewer' && view === 'security' ? (
    <ReviewWorkspace key="security" domain="security" selectedId={selectedId} records={records} access={access} config={config} refreshed={refresh} dirtyChanged={setDirty} openCase={id => { navigate('security', id); }} back={backToList} backLabel={backLabel} openDomain={openDomain} />
  ) : area === 'reviewer' && view === 'catalog' ? (
    <ConnectorCatalog key={`catalog-${catalogPendingOnly}-${catalogScope}`} access={access} dirtyChanged={setDirty} initialPendingOnly={catalogPendingOnly} initialScope={catalogScope} />
  ) : view === 'detail' && selected ? (
    area === 'reviewer' ? <GuidedReviewCase key={selected.id} record={selected} domain="platform" access={access} config={config} refreshed={refresh} dirtyChanged={setDirty} back={backToList} backLabel={backLabel} openDomain={openDomain} /> : <Detail
      record={selected}
      config={config}
      reviewerEmail={email}
      canReview={false}
      back={() => navigate('inbox')}
      saved={refresh}
      dirtyChanged={setLifecycleDirty}
    />
  ) : view === 'detail' ? (
    <section className="panel"><h2>Use case unavailable</h2><p>The record is outside your current Dataverse access or no longer exists. The link does not grant additional permissions.</p><button className="btn" onClick={area === 'reviewer' ? backToList : () => navigate('inbox')}>Back to use cases</button></section>
  ) : area === 'submitter' ? (
    <Submitter records={records} config={config} email={email} open={open} />
  ) : access.portfolioRead && (view === 'overview' || view === 'matrix') ? (
    <>{insightsBar(view)}<Overview
      records={records}
      open={open}
      showMatrix={() => navigate('matrix')}
      showInbox={() => navigate('cases')}
      showOverview={() => navigate('overview')}
      matrixView={view === 'matrix'}
    /></>
  ) : <AllUseCases records={records} open={id => openById(id)} />;

  return (
    <div className="studio-shell"><div className={`app ${navCollapsed ? 'nav-collapsed' : ''}`}>
      <aside aria-label="App navigation">
        <div className="brand">
          <span className="brand__mark">
            <MicrosoftLogo size={22} />
          </span>
          <div>
            <h1>Agentic Use Case Studio v2</h1>
            <p>Intake, value & governance</p>
          </div>
        </div>
        <span className="brandrule" aria-hidden="true" />
        <button type="button" className={`btn primary cs-submit ${area === 'submitter' ? 'is-active' : ''}`} title="Submit an idea" aria-label={navCollapsed ? 'Submit an idea' : undefined} onClick={() => switchArea('submitter')}><Glyph name="send" /><span className="nav-label">Submit an idea</span></button>
        <nav aria-label="Main">
          {access && reviewTeams(access).length > 0 && navItem(area === 'reviewer' && view === 'reviews', 'list', 'My reviews', () => navigate('reviews'), readyCount)}
          {navItem(area === 'reviewer' && (view === 'cases' || view === 'inbox'), 'cases', 'All use cases', () => navigate('cases'))}
          {insightTabs.length > 0 && navItem(area === 'reviewer' && INSIGHT_VIEWS.includes(view), 'value', 'Insights', () => { if (navigate(insightTabs[0].view)) setArea('reviewer'); })}
          {(access?.platformRead || access?.securityRead) && navItem(area === 'reviewer' && view === 'catalog', 'connector', 'Connector catalog', () => { if (navigate('catalog')) { setArea('reviewer'); setCatalogPendingOnly(false); setCatalogScope('all'); } })}
          {(access?.productAdmin || access?.financeSettings) && navItem(area === 'reviewer' && view === 'settings', 'settings', 'Configuration', () => { if (navigate('settings')) setArea('reviewer'); })}
        </nav>
        <button className="nav" type="button" title="Refresh" aria-label={navCollapsed ? 'Refresh' : undefined} onClick={() => { if (!hasUnsaved || window.confirm('Discard unsaved entries and refresh?')) { setDirty(false); setLifecycleDirty(false); accessRef.current = null; void refresh(); } }}>
          <IconRefresh size={16} />
          <span className="nav-label">Refresh</span>
        </button>
        <button className="nav" type="button" title={theme === 'dark' ? 'Light theme' : 'Dark theme'} aria-label={navCollapsed ? (theme === 'dark' ? 'Light theme' : 'Dark theme') : undefined} onClick={toggle}>
          {theme === 'dark' ? <IconSun size={16} /> : <IconMoon size={16} />}
          <span className="nav-label">{theme === 'dark' ? 'Light theme' : 'Dark theme'}</span>
        </button>
        <button className="nav cs-collapse" type="button" title={navCollapsed ? 'Expand navigation' : 'Collapse navigation'} aria-label={navCollapsed ? 'Expand navigation' : 'Collapse navigation'} aria-expanded={!navCollapsed} onClick={() => setNavCollapsed(!navCollapsed)}>
          <Glyph name="back" />
          <span className="nav-label">Collapse</span>
        </button>
        <p className="signed">
          Signed in as
          <br />
          <b>{email || 'Power Apps user'}</b>
        </p>
        <MicrosoftWordmark />
      </aside>
      <main>{main}</main>
    </div></div>
  );
}
