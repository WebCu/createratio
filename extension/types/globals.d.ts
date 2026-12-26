declare global {
  type LocalDate = string & { readonly __brand: 'LocalDate' };
  type Milliseconds = number & { readonly __brand: 'Milliseconds' };
  type Seconds = number & { readonly __brand: 'Seconds' };
  type Minutes = number & { readonly __brand: 'Minutes' };
  type AccessMinutes = Minutes & { readonly __range: 'AccessMinutes' };
  type SiteId = string & { readonly __brand: 'SiteId' };
  type VettedSiteId = SiteId & { readonly __vetted: true };
  type WebsiteDomain = string & { readonly __brand: 'WebsiteDomain' };
  type SiteMode = 'create' | 'consume' | 'neutral';
  type SiteAction = { button: Element; action: string; submission: boolean };
  type SiteAdapter = { mode(): SiteMode; action(event: Event): SiteAction | null };
  type SiteAccessPolicy = {
    domains: string[];
    home: string;
    redirectRuleId: number;
    ruleIds: number[];
    unrestrictedRules: chrome.declarativeNetRequest.Rule[];
    sessionRules: chrome.declarativeNetRequest.Rule[];
  };
  type SiteIntegration = {
    id: VettedSiteId;
    name: string;
    hosts: string[];
    actions: string[];
    defaultEnabled?: boolean;
    access?: SiteAccessPolicy;
    classifyPage(state: { url: string; [key: string]: unknown }): SiteMode;
    create(context: { document: Document; location: Location; dom: ReturnType<typeof PageQueries> }): SiteAdapter;
  };
  type Intention = string & { readonly __brand: 'Intention' };
  type CreationStatsField = (typeof Core.FIELDS)[number];
  type CreationStats = {
    [Field in CreationStatsField]: Field extends `${string}Sec` ? Seconds : number;
  } & { readonly __brand: 'CreationStats' };
  type StoredCreationRow = {
    [Field in CreationStatsField]?: Field extends `${string}Sec` ? Seconds : number;
  } & { [key: string]: unknown };
  type CreationDay = { [site: string]: StoredCreationRow } & { readonly __brand: 'CreationDay' };
  type CreationScore = number & { readonly __brand: 'CreationScore' };
  type DailyTarget = number & { readonly __brand: 'DailyTarget' };
  type ScrollFrictionStrength = number & { readonly __brand: 'ScrollFrictionStrength' };
  type EpochTime = number & { readonly __brand: 'EpochTime' };
  type PageTime = number & { readonly __brand: 'PageTime' };
  type StoredSettings = { [key: string]: unknown };
  type SiteOverride = { [Preference in AccessPreference]?: AccessMinutes } & { [key: string]: unknown };
  type Preferences = typeof Core.DEFAULT_SETTINGS & {
    siteOverrides?: Record<string, SiteOverride>;
    [key: string]: unknown;
  };
  type StoredData = { settings?: StoredSettings; [key: string]: unknown };
  type AccessStatus = {
    site: VettedSiteId;
    enabled: boolean;
    goalAllowed: boolean;
    name: string;
    home: string;
    remainingMs: Milliseconds;
    expiresAt: EpochTime | null;
    readyAt: EpochTime | null;
    refilledAt: EpochTime | null;
    waitSeconds: Seconds;
    sessionMinutes: AccessMinutes;
  };
  type SiteAccessApi = {
    handle(message: RuntimeMessage, sender: chrome.runtime.MessageSender): Promise<unknown>;
    reconcile(closeAll?: boolean): Promise<Record<string, AccessStatus>>;
    siteForURL(raw: string): VettedSiteId | null;
    gateURL(site: VettedSiteId): string;
    creationPacket(packet: DeliveryPacket, access: Record<string, Partial<AccessStatus>>): Promise<DeliveryPacket>;
    setBeforeNavigate(handler: (tab: chrome.tabs.Tab) => Promise<void>): void;
  };
  type ContentOwner = { prepare(force: boolean): Promise<boolean>; resume(): void; stop(): void };
  type ContentLifecycleApi = { register(name: 'guard' | 'tracker', owner: ContentOwner): void };
  type RefillAnimationApi = {
    render(target: HTMLElement, access: { refilledAt?: unknown; remainingMs: number }): void;
    waitForFill(target: HTMLElement): Promise<void> | undefined;
  };
  type SocialSharingApi = {
    mount(options: { messages: RuntimeMessenger; range: () => HistoryRange; error: (message?: string) => void }): {
      clear(): void;
    };
  };
  var Core: typeof import('../core/core.js');
  var TrackerCore: typeof import('../core/tracker-core.js');
  var Sites: typeof import('../sites/index.js');
  var SITE_MODULES: Record<string, unknown> | undefined;
  var PageQueries: typeof import('../src/content/dom.js');
  var RuntimeMessages: typeof import('../src/shared/messages.js');
  var MessageContracts: typeof import('../src/background/message-contracts.js');
  var SiteAccessModel: typeof import('../src/background/site-access.js');
  var ActivityHistory: typeof import('../src/background/history.js');
  var WebTime: typeof import('../src/background/web-time.js');
  var ExtensionUpdates: typeof import('../src/background/updates.js');
  var CreationReport: typeof import('../src/pages/dashboard/report.js');
  var SocialCard: typeof import('../src/pages/dashboard/share-card.js');
  var ScrollFriction: typeof import('../src/content/scroll-friction.js');
  var SiteAccess: SiteAccessApi;
  var RefillAnimation: RefillAnimationApi;
  var ContentLifecycle: ContentLifecycleApi | undefined;
  var SocialSharing: SocialSharingApi;
  var browser: typeof chrome | undefined;
  var module: { exports: unknown } | undefined;
  function require(id: string): unknown;
  function importScripts(...urls: string[]): void;
}

export {};
