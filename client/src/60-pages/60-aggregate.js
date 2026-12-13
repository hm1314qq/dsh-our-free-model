    function PageHero(props) {
      const { title, sub, children } = props
      return h('header', { className: 'ofm_hero ofm_glass' },
        h('div', { className: 'ofm_pagehead' },
          h('div', { className: 'ofm_pagetitle' },
            h('h2', null, title),
            h('p', { className: 'ofm_pagesub' }, sub)),
          children))
    }

    // ── 聚合渠道 / 省 Token / 路由 ─────────────────────────────────────────────
    /**
     * One panel fetch per page, plus the merge for what a write answers with.
     *
     * `useAsync` above re-reads the whole payload after a write. These three
     * pages must not do that: every control's POST already answers with the state
     * the host stored, and a re-read would either double the round trips or open a
     * window where a switch shows what was *clicked* rather than what was saved.
     * So the payload lives here and the caller merges the POST answer in through
     * `patch`. The shimmer is for the first answer only — a reload after a write
     * keeps the current panel on screen instead of collapsing it back.
     */
    function usePanel(loader, deps) {
      const [state, setState] = useState({ status: 'loading', data: undefined, error: '' })
      const run = useCallback(() => {
        let alive = true
        setState(current => ({ status: current.data === undefined ? 'loading' : 'ready', data: current.data, error: '' }))
        loader()
          .then(data => { if (alive) setState({ status: 'ready', data, error: '' }) })
          .catch(error => {
            if (!alive) return
            setState(current => current.data === undefined
              ? { status: 'error', data: undefined, error: String(error?.message ?? error) }
              : { status: 'ready', data: current.data, error: String(error?.message ?? error) })
          })
        return () => { alive = false }
      }, deps)
      useEffect(() => run(), [run])
      const patch = useCallback(update => setState(current => current.data === undefined
        ? current
        : { ...current, data: typeof update === 'function' ? update(current.data) : { ...current.data, ...update } }), [])
      return { ...state, reload: run, patch }
    }

    /** First-fetch placeholder: three shimmering cards, not one grey line. */
    function PanelSkeleton() {
      return h('div', { className: 'ofm_grid', 'aria-hidden': 'true' },
        h('div', { className: 'ofm_skel' }), h('div', { className: 'ofm_skel' }), h('div', { className: 'ofm_skel' }))
    }

    /**
     * A load failure that names what failed and offers the retry.
     *
     * The older pages render nothing at all when a route refuses, which reads as
     * "this plugin has no such feature". Each of the three new pages passes its
     * own title, because "cannot read the provider registry" and "cannot read the
     * chain settings" are different sentences to act on.
     */
    function PanelError(props) {
      const { t, title, message, onRetry } = props
      return h('div', { className: 'ofm_callout ofm_error ofm_rise' },
        h('div', { style: { flex: 1, minWidth: 0 } },
          h('b', null, title),
          h('div', null, message)),
        h(Button, { kind: 'ghost', onClick: onRetry }, t('retry')))
    }

    /** Copy-to-clipboard that answers the click, so a copy is never silent. */
    function CopyButton(props) {
      const { t, text } = props
      const [done, setDone] = useState(false)
      useEffect(() => {
        if (!done) return
        const timer = setTimeout(() => setDone(false), 1400)
        return () => clearTimeout(timer)
      }, [done])
      return h(Button, {
        kind: 'ghost',
        onClick: () => copy(text, ok => { if (ok) setDone(true) }),
      }, done ? t('eac.copied') : t('eac.copy'))
    }

    /** A switch with its one-line explanation underneath. */
    function ToggleRow(props) {
      const { label, hint, checked, disabled, onChange } = props
      return h('div', { className: 'ofm_field' },
        h(Switch, { checked, label, disabled, onChange }),
        hint === undefined ? null : h('span', null, hint))
    }

    // Labels for the ids the host serves. Literal t() calls inside an object
    // literal rather than a key table, because a key the copy lint cannot see is
    // a key it reports as unused (the same shape the pool-reason table uses).
    const AGG_CATEGORY = t => ({
      apikey: t('agg.category.apikey'),
      free: t('agg.category.free'),
      'free-tier': t('agg.category.freeTier'),
      local: t('agg.category.local'),
      oauth: t('agg.category.oauth'),
    })
    const AGG_AUTH = t => ({
      apiKey: t('agg.auth.apiKey'),
      none: t('agg.auth.none'),
      oauth: t('agg.auth.oauth'),
      adc: t('agg.auth.adc'),
    })
    const SAVER_LEVEL = t => ({
      off: t('saver.level.off'),
      lite: t('saver.level.lite'),
      full: t('saver.level.full'),
      ultra: t('saver.level.ultra'),
      'wenyan-lite': t('saver.level.wenyanLite'),
      wenyan: t('saver.level.wenyan'),
      'wenyan-ultra': t('saver.level.wenyanUltra'),
    })
    const LANE_LABEL = t => ({
      free: t('routing.channel.free'),
      eac: t('routing.channel.eac'),
      kilo: t('routing.channel.kilo'),
      aggregate: t('routing.channel.aggregate'),
      combo: t('routing.channel.combo'),
    })
    const VISIBILITY_LANES = ['free', 'kilo', 'eac', 'aggregate', 'subscription', 'combo', 'account', 'extension']
    const VISIBILITY_LANE_LABEL = t => ({
      free: t('visibility.lane.free'),
      kilo: t('visibility.lane.kilo'),
      eac: t('visibility.lane.eac'),
      aggregate: t('visibility.lane.aggregate'),
      subscription: t('visibility.lane.subscription'),
      combo: t('visibility.lane.combo'),
      account: t('visibility.lane.account'),
      extension: t('visibility.lane.extension'),
    })

    /**
     * Auth kinds this lane cannot drive.
     *
     * `oauth` needs an interactive login and `adc` a cloud-side credential, so
     * the aggregate lane skips them when it builds the catalog. Offering one in
     * the picker would be offering a provider whose key field can never work, so
     * they are shown and marked instead of hidden — "this exists and this lane
     * will not call it" is the honest sentence.
     */
    const AGG_UNUSABLE = new Set(['oauth', 'adc'])

    /** `a, b` / `a\nb` -> `['a','b']`, the shape POST /providers stores. */
    const parseModelIds = value => String(value ?? '').split(/[\n,]+/).map(part => part.trim()).filter(part => part !== '')

    /** How many catalog rows one provider contributes right now, read from
     *  /summary: "configured" must never imply "in the model picker". */
    const contributedBy = (catalog, providerId) => (catalog ?? [])
      .filter(row => row.channel === 'aggregate' && row.providerId === providerId).length

    const miniBtn = (label, onClick, options = {}) => h('button', {
      type: 'button',
      className: 'ofm_minibtn' + (options.danger === true ? ' danger' : ''),
      disabled: options.disabled === true,
      title: options.title,
      onClick,
    }, label)

    /**
     * The add-provider picker: the whole registry, filtered.
     *
     * Every row carries what the decision needs — category, wire format, auth
     * kind, how many models ship with it, where to get a key and the free-tier
     * note — because "which of these 76 is worth a key" is the actual question.
     * Rows are capped; the counts say how many matched.
     */
    function ProviderPicker(props) {
      const { t, registry, onPick } = props
      const [query, setQuery] = useState('')
      const [category, setCategory] = useState('')
      const [format, setFormat] = useState('')
      const [auth, setAuth] = useState('')
      const categories = AGG_CATEGORY(t)
      const auths = AGG_AUTH(t)
      const needle = query.trim().toLowerCase()
      const matched = registry.filter(row => {
        if (category !== '' && row.category !== category) return false
        if (format !== '' && row.format !== format) return false
        if (auth !== '' && row.authKind !== auth) return false
        if (needle === '') return true
        return `${row.id} ${row.name}`.toLowerCase().includes(needle)
      })
      const shown = matched.slice(0, 48)
      const formats = [...new Set(registry.map(row => row.format))].sort()
      return h('div', { className: 'ofm_panel ofm_rise' },
        h('div', { className: 'ofm_paneltitle' }, t('agg.addTitle'),
          h('span', { className: 'ofm_sec_hint' }, t('agg.showing').replace('{shown}', String(shown.length)).replace('{total}', String(matched.length)))),
        h('div', { className: 'ofm_row' },
          h('div', { className: 'ofm_field', style: { flex: '1 1 180px' } },
            h('span', null, t('agg.search')),
            h('input', { className: 'ofm_input', value: query, placeholder: t('agg.search'), onChange: event => setQuery(event.target.value) })),
          h('div', { className: 'ofm_field' }, h('span', null, t('agg.filterCategory')),
            h('select', { className: 'ofm_input', value: category, onChange: event => setCategory(event.target.value) },
              h('option', { value: '' }, t('agg.filterAll')),
              Object.keys(categories).map(id => h('option', { key: id, value: id }, categories[id])))),
          h('div', { className: 'ofm_field' }, h('span', null, t('agg.filterFormat')),
            h('select', { className: 'ofm_input', value: format, onChange: event => setFormat(event.target.value) },
              h('option', { value: '' }, t('agg.filterAll')),
              formats.map(id => h('option', { key: id, value: id }, id)))),
          h('div', { className: 'ofm_field' }, h('span', null, t('agg.filterAuth')),
            h('select', { className: 'ofm_input', value: auth, onChange: event => setAuth(event.target.value) },
              h('option', { value: '' }, t('agg.filterAll')),
              Object.keys(auths).map(id => h('option', { key: id, value: id }, auths[id]))))),
        h('p', { className: 'ofm_note' }, t('agg.addHint')),
        shown.length === 0
          ? h('p', { className: 'ofm_note' }, t('agg.noMatch'))
          : h('div', { className: 'ofm_picklist' }, shown.map((row, index) => {
            const blocked = AGG_UNUSABLE.has(row.authKind)
            return h('div', {
              key: row.id, className: 'ofm_pickrow ofm_rise',
              style: { animationDelay: `${Math.min(index, 12) * 18}ms` },
            },
            h('span', { className: 'ofm_pickhead' },
              h('b', { title: row.name }, row.name),
              blocked ? h('span', { className: 'ofm_tagpill dead' }, t('agg.notUsable')) : null),
            h('span', { className: 'ofm_pickmeta' },
              h('span', { className: 'ofm_tag' }, categories[row.category] ?? row.category),
              h('span', { className: 'ofm_tag' }, row.format),
              h('span', { className: 'ofm_tag' }, auths[row.authKind] ?? row.authKind),
              h('span', null, t('agg.modelCount').replace('{n}', String(row.modelCount)))),
            blocked
              ? h('span', { className: 'ofm_picknote' }, t('agg.notUsableWhy').replace('{kind}', auths[row.authKind] ?? row.authKind))
              : h('span', { className: 'ofm_row' },
                row.credentialUrl === '' ? null
                  : h('a', { className: 'ofm_starlink', href: row.credentialUrl, target: '_blank', rel: 'noreferrer' }, t('agg.credential')),
                miniBtn(t('agg.select'), () => onPick(row))),
            row.notes === '' ? null : h('span', { className: 'ofm_picknote' }, row.notes))
          })))
    }

    /**
     * One provider's editor, shared by "configure" and "add".
     *
     * The key box starts empty on purpose and an empty box means *keep*: the host
     * distinguishes an absent field from an empty string, and conflating them is
     * what silently kept a key the user believed they had deleted. Deleting one
     * is therefore its own button, and it says what it does.
     */
    function ProviderEditor(props) {
      const { t, provider, state, contributions, onSaved, onRemoved, onChanged, showContributions = true } = props
      const fresh = state === undefined
      const [enabled, setEnabled] = useState(state?.enabled !== false)
      const [baseUrl, setBaseUrl] = useState(state?.baseUrl ?? '')
      const [key, setKey] = useState('')
      const [models, setModels] = useState((state?.models ?? []).join(', '))
      const [verdict, setVerdict] = useState(state?.lastTest ?? null)
      const [found, setFound] = useState(null)
      const [confirm, setConfirm] = useState(false)
      const [busy, setBusy] = useState('')
      const [error, setError] = useState('')

      const run = async (kind, action) => {
        setBusy(kind)
        setError('')
        try { await action() } catch (failure) { setError(String(failure?.message ?? failure)) } finally { setBusy('') }
      }
      const save = () => run('save', async () => {
        const body = { providerId: provider.id, enabled, baseUrl, models: parseModelIds(models) }
        if (key !== '') body.apiKey = key
        const answer = await post('/providers', body)
        setKey('')
        onSaved(answer.aggregate, provider, fresh)
      })
      const clearKey = () => run('clear', async () => {
        const answer = await post('/providers', { providerId: provider.id, apiKey: '' })
        setKey('')
        onSaved(answer.aggregate, provider, false)
      })
      const test = () => run('test', async () => {
        // A listing probe, not a generation: the host verifies the key by asking
        // for the model list, so this costs no tokens. `status: 0` with ok:false
        // is its own verdict — "cannot be verified without spending a
        // generation" — and reads as a warning, not as a rejected key.
        const answer = await post('/providers/test', { providerId: provider.id }, 60_000)
        setVerdict({ at: Date.now(), ok: answer.ok === true, status: Number(answer.status) || 0, message: String(answer.message ?? '') })
      })
      const discover = () => run('discover', async () => {
        const answer = await post('/providers/discover', { providerId: provider.id }, 60_000)
        setFound(Array.isArray(answer.models) ? answer.models : null)
        // The host persisted the ids and rebuilt the catalog; re-read both views
        // so the contribution counts and the key fingerprint stay true.
        onChanged?.()
      })

      return h('div', { className: 'ofm_rise', style: { display: 'flex', flexDirection: 'column', gap: 10 } },
        h('div', { className: 'ofm_pickmeta' },
          h('span', { className: 'ofm_tag' }, AGG_CATEGORY(t)[provider.category] ?? provider.category),
          h('span', { className: 'ofm_tag' }, provider.format),
          h('span', { className: 'ofm_tag' }, AGG_AUTH(t)[provider.authKind] ?? provider.authKind),
          // The card prints this one line above the editor, so it is suppressed
          // there; the add-provider flow renders the editor alone and keeps it.
          showContributions === false ? null : h('span', null, t('agg.contributes').replace('{n}', String(contributions)))),
        h('div', { className: 'ofm_duo' },
          ToggleRow({
            label: t('agg.enabled'), checked: enabled, disabled: busy !== '',
            onChange: () => { if (busy === '') setEnabled(value => !value) },
          }),
          field(t('agg.key'),
            h('input', {
              className: 'ofm_input', type: 'password', value: key, placeholder: t('agg.keyPlaceholder'),
              autoComplete: 'off', disabled: busy !== '',
              onChange: event => setKey(event.target.value),
            })),
          field(t('agg.baseUrl'),
            h('input', {
              className: 'ofm_input', value: baseUrl, placeholder: provider.baseUrl, disabled: busy !== '',
              onChange: event => setBaseUrl(event.target.value),
            })),
          field(t('agg.models'),
            h('textarea', {
              className: 'ofm_input', rows: 2, value: models, placeholder: t('agg.modelsPlaceholder'),
              disabled: busy !== '',
              onChange: event => setModels(event.target.value),
            }))),
        h('div', { className: 'ofm_row' },
          h('span', { className: 'ofm_note' }, t('agg.keyKeep')),
          state?.hasKey === true ? h('span', { className: 'ofm_note' }, t('agg.hasKey').replace('{hint}', state.keyHint)) : h('span', { className: 'ofm_note' }, t('agg.noKey')),
          state?.hasKey === true ? miniBtn(t('agg.keyClear'), clearKey, { danger: true, disabled: busy !== '', title: t('agg.keyClearWarn') }) : null),
        h('div', { className: 'ofm_row' },
          h('span', { className: 'ofm_note' }, t('agg.baseUrlHint')),
          provider.baseUrl === '' ? null : h('span', { className: 'ofm_note' }, t('agg.baseUrlDefault').replace('{url}', provider.baseUrl)),
          provider.baseUrlOverrideEnv === '' ? null : h('span', { className: 'ofm_note' }, t('agg.baseUrlEnv').replace('{env}', provider.baseUrlOverrideEnv))),
        h('p', { className: 'ofm_note' }, t('agg.modelsHint')),
        h('div', { className: 'ofm_row' },
          h(Button, { kind: 'primary', disabled: busy !== '', onClick: save }, busy === 'save' ? t('agg.saving') : fresh ? t('agg.add') : t('agg.save')),
          miniBtn(t('agg.test'), test, { disabled: busy !== '' }),
          miniBtn(t('agg.discover'), discover, { disabled: busy !== '' }),
          h('span', { className: 'spacer', style: { marginLeft: 'auto' } }),
          fresh ? null : (confirm
            ? h(Fragment, null,
              miniBtn(t('agg.removeConfirm'), () => run('remove', async () => {
                const answer = await post('/providers/remove', { providerId: provider.id })
                onRemoved(answer.aggregate, provider)
              }), { danger: true, disabled: busy !== '' }),
              miniBtn(t('agg.cancel'), () => setConfirm(false), { disabled: busy !== '' }))
            : miniBtn(t('agg.remove'), () => setConfirm(true), { danger: true, disabled: busy !== '' }))),
        confirm ? h('p', { className: 'ofm_note' }, t('agg.removeWarn')) : null,
        h('div', { className: 'ofm_row' },
          verdict === null ? h('span', { className: 'ofm_note' }, t('agg.neverTested'))
            : h(Fragment, null,
              h(Pill, { tone: verdict.ok === true ? 'ok' : verdict.status === 0 ? 'warn' : 'err' },
                verdict.ok === true ? t('agg.testOk') : verdict.status === 0 ? t('agg.testUnverified') : t('agg.testFailed')),
              h('span', { className: 'ofm_note' }, t('agg.testAt').replace('{when}', ago(verdict.at, t.locale)))),
          busy === 'test' ? h('span', { className: 'ofm_note' }, t('agg.testing')) : null,
          busy === 'discover' ? h('span', { className: 'ofm_note' }, t('agg.discovering')) : null),
        verdict !== null && verdict.ok !== true && verdict.status === 0
          ? h('p', { className: 'ofm_note' }, t('agg.testUnverifiedWhy')) : null,
        verdict !== null && verdict.message !== '' ? h('p', { className: 'ofm_note' }, verdict.message) : null,
        found === null
          ? null
          : h('div', { className: 'ofm_row' },
            h('span', { className: 'ofm_note' }, found.length === 0 ? t('agg.discoveredNone') : t('agg.discovered').replace('{n}', String(found.length))),
            found.length === 0 ? null : miniBtn(t('agg.discoveredUse'), () => setModels(found.join(', ')))),
        error === '' ? null : h('div', { className: 'ofm_callout ofm_error' },
          h('div', null, h('b', null, t('agg.failed')), h('div', null, error))))
    }

    /** Registry identity stays visible even after its saved configuration is removed. */
    function ProviderCard(props) {
      const { t, provider, state, contributions, onSaved, onRemoved, onChanged } = props
      const [expanded, setExpanded] = useState(false)
      const fresh = state === undefined
      const blocked = AGG_UNUSABLE.has(provider.authKind)
      return h('article', { className: 'ofm_provider', 'data-provider': provider.id },
        h('div', { className: 'ofm_cardhead' },
          h('span', { className: 'ofm_cardname', title: provider.name }, provider.name),
          h('span', { className: 'ofm_tagpill' },
            fresh ? t('agg.unconfigured') : state.enabled === false ? t('agg.disabled') : t('agg.configured'))),
        h('div', { className: 'ofm_id' }, provider.id),
        h('div', { className: 'ofm_pickmeta' },
          h('span', { className: 'ofm_tag' }, AGG_CATEGORY(t)[provider.category] ?? provider.category),
          h('span', { className: 'ofm_tag' }, provider.format),
          h('span', null, t('agg.modelCount').replace('{n}', String(provider.modelCount)))),
        fresh ? null : h('div', { className: 'ofm_metrics' },
          h('span', null, contributions > 0 ? t('agg.contributes').replace('{n}', String(contributions)) : t('agg.contributesNone')),
          h('span', null, state.hasKey === true ? t('agg.hasKey').replace('{hint}', state.keyHint) : t('agg.noKey'))),
        blocked ? h('p', { className: 'ofm_note' },
          t('agg.notUsableWhy').replace('{kind}', AGG_AUTH(t)[provider.authKind] ?? provider.authKind)) : null,
        // WorkBuddy's balance and check-in live on the card itself, not behind
        // the editor: they are state to read, not settings to edit, and a user
        // looking for today's check-in should not have to open a key editor.
        h('div', { className: 'ofm_directoryactions' },
          provider.credentialUrl === '' ? h('span') : h('a', {
            className: 'ofm_starlink', href: provider.credentialUrl, target: '_blank', rel: 'noreferrer noopener',
          }, t('agg.credential')),
          h('button', {
            type: 'button', className: `ofm_btn ${fresh && !expanded ? 'primary' : 'ghost'}`,
            disabled: blocked && fresh, 'aria-expanded': expanded, 'aria-controls': `ofm-provider-${provider.id}`,
            onClick: () => setExpanded(value => !value),
          }, expanded ? t('chan.collapse') : fresh ? t('agg.connect') : t('agg.manage'))),
        expanded ? h('div', { className: 'ofm_directorydetail', id: `ofm-provider-${provider.id}` },
          h(ProviderEditor, {
            key: fresh ? 'new' : 'saved', t, provider, state, contributions, onSaved, onChanged,
            onRemoved: (aggregate, removed) => { setExpanded(false); onRemoved(aggregate, removed) },
            showContributions: false,
          })) : null)
    }

    /**
     * WorkBuddy's own card: balance, today's check-in, the daily switch.
     *
     * The account is the desktop app's sign-in, so there is nothing to add
     * here — only to read and to claim. Both halves answer separately, and a
     * failed read of one does not hide the other: a spent login still shows
     * the last check-in record, and a billing read failure still names the
     * account it could not ask about.
     */
    function WorkBuddyBilling(props) {
      const { t } = props
      // One card per build, like Qoder's two providers: the id decides which
      // account, which balance and which daily record this card reads.
      const realm = props.realm === 'global' ? 'global' : 'cn'
      const title = realm === 'global' ? t('wb.titleGlobal') : t('wb.titleCn')
      const [expanded, setExpanded] = useState(false)
      const [state, setState] = useState({ status: 'loading', data: undefined, error: '' })
      const [busy, setBusy] = useState('')
      const [notice, setNotice] = useState('')
      const [login, setLogin] = useState(null)
      const load = useCallback(() => {
        let alive = true
        setState(current => ({ ...current, status: current.data === undefined ? 'loading' : 'ready' }))
        // Two upstream reads (balance and status), each with its own timeout:
        // the page's 8 s default would abort a slow billing host every time.
        api(`/workbuddy/credits?realm=${realm}`, { timeout: 30_000 })
          .then(data => { if (alive) setState({ status: 'ready', data, error: '' }) })
          .catch(error => {
            if (!alive) return
            setState(current => current.data === undefined
              ? { status: 'error', data: undefined, error: String(error?.message ?? error) }
              : { ...current, status: 'ready', error: String(error?.message ?? error) })
          })
        return () => { alive = false }
      }, [realm])
      useEffect(() => load(), [load])

      const claim = async () => {
        setBusy('claim')
        setNotice('')
        try {
          const answer = await post('/workbuddy/checkin', { realm }, 30_000)
          if (answer.ok !== true) setNotice(`${t('wb.claimFailed')}${answer.error ?? ''}`)
          setState(current => current.data === undefined ? current : {
            ...current,
            data: {
              ...current.data,
              checkin: answer.checkin ?? current.data.checkin,
              auto: answer.auto ?? current.data.auto,
            },
          })
          const fresh = await api(`/workbuddy/credits?realm=${realm}`, { timeout: 30_000 }).catch(() => null)
          if (fresh !== null) setState({ status: 'ready', data: fresh, error: '' })
        } catch (error) {
          setNotice(`${t('wb.claimFailed')}${String(error?.message ?? error)}`)
        } finally {
          setBusy('')
        }
      }
      const setAuto = async enabled => {
        setBusy('auto')
        setNotice('')
        try {
          const answer = await post('/workbuddy/checkin/auto', { realm, enabled })
          setState(current => current.data === undefined ? current : {
            ...current, data: { ...current.data, auto: answer.auto ?? current.data.auto },
          })
        } catch (error) {
          setNotice(String(error?.message ?? error))
        } finally {
          setBusy('')
        }
      }
      // The browser route: the same handshake the desktop app uses, so this
      // card can add an account on a machine that never ran the app.
      const startLogin = async () => {
        if (busy !== '' || login !== null) return
        setBusy('login')
        setNotice('')
        // Reserve the tab inside the click. The login URL arrives in a later
        // answer, and a window.open from a promise loses the user's activation.
        let popup = null
        try { popup = window.open('about:blank', '_blank') } catch { popup = null }
        try {
          const answer = await post('/workbuddy/login/start', { realm })
          if (typeof answer.authUrl !== 'string' || answer.authUrl === '') {
            throw new Error(answer.error ?? 'no sign-in URL')
          }
          if (popup !== null) {
            try { popup.location.replace(answer.authUrl) } catch { popup = null }
          }
          if (popup === null) window.open(answer.authUrl, '_blank', 'noopener')
          setNotice(t('wb.loginHint'))
          setLogin({ state: answer.state, realm: answer.realm ?? realm, startedAt: Date.now() })
        } catch (error) {
          try { popup?.close() } catch { /* already closed */ }
          setBusy('')
          setNotice(`${t('wb.loginFailed')}${String(error?.message ?? error)}`)
        }
      }
      const removeAccount = async id => {
        setBusy('account')
        setNotice('')
        try {
          const answer = await post('/workbuddy/account/remove', { id, realm })
          setState(current => current.data === undefined ? current : {
            ...current, data: { ...current.data, accounts: answer.accounts ?? [] },
          })
          load()
        } catch (error) {
          setNotice(String(error?.message ?? error))
        } finally {
          setBusy('')
        }
      }
      // The channel switch is the same one the pack's cards carry: it takes this
      // build's models out of the picker without touching the account.
      const toggleChannel = async () => {
        if (busy !== '' || state.data === undefined) return
        const enabled = state.data.channelEnabled === false
        setBusy('channel')
        setNotice('')
        try {
          await post('/workbuddy/channel', { realm, enabled })
          setState(current => current.data === undefined ? current : {
            ...current, data: { ...current.data, channelEnabled: enabled },
          })
        } catch (error) {
          setNotice(String(error?.message ?? error))
        } finally {
          setBusy('')
        }
      }
      // One poll every 2.5 s, for five minutes: the window the upstream keeps a
      // state alive. A finished login stores the account before it answers, so
      // closing this page at any point cannot lose it.
      useEffect(() => {
        if (login === null) return undefined
        let alive = true
        let pending = false
        const timer = setInterval(async () => {
          if (pending) return
          if (Date.now() - login.startedAt > 5 * 60_000) {
            if (alive) { setLogin(null); setBusy(''); setNotice(t('wb.loginExpired')) }
            return
          }
          pending = true
          try {
            const answer = await post('/workbuddy/login/poll', { state: login.state, realm: login.realm }, 30_000)
            if (!alive) return
            if (answer.done === true) {
              setLogin(null)
              setBusy('')
              setNotice(t('wb.loginDone').replace('{name}', answer.account?.label ?? ''))
              load()
            }
          } catch (error) {
            if (alive) {
              setLogin(null)
              setBusy('')
              setNotice(`${t('wb.loginFailed')}${String(error?.message ?? error)}`)
            }
          } finally {
            pending = false
          }
        }, 2500)
        return () => { alive = false; clearInterval(timer) }
      }, [login, load])

      if (state.status === 'loading') return h('div', { className: 'ofm_skel' })
      if (state.status === 'error') {
        return h('div', { className: 'ofm_callout ofm_error' },
          h('div', { style: { flex: 1, minWidth: 0 } },
            h('b', null, t('wb.loadFailed')),
            h('div', null, state.error)),
          h(Button, { kind: 'ghost', onClick: load }, t('wb.retry')))
      }
      const data = state.data ?? {}
      const credits = data.credits
      const checkin = data.checkin
      const auto = data.auto
      const creditsLine = credits !== null && credits !== undefined
        ? `${credits.total}`
        : data.creditsError !== '' ? data.creditsError : t('wb.unknown')
      const checkinLine = checkin === null || checkin === undefined
        ? (data.checkinError !== '' ? data.checkinError : t('wb.unknown'))
        : checkin.active !== true ? t('wb.checkinInactive')
          : checkin.todayCheckedIn === true
            ? t('wb.checkinDone').replace('{days}', String(checkin.streakDays))
            : t('wb.checkinOpen').replace('{credit}', String(checkin.dailyCredit))
      // The same article shell the pack's channel cards use, so this row sits in
      // the same list and reads the same way: head, state dot, counts, one action
      // button, and the detail only when expanded.
      const connected = data.account !== ''
      const channelOff = data.channelEnabled === false
      const edition = realm === 'global' ? t('wb.realm.global') : t('wb.realm.cn')
      const connectedAccounts = Array.isArray(data.accounts) ? data.accounts.length : 0
      return h('article', {
        className: `ofm_chan compact${connected ? '' : ' off'}${channelOff ? ' off' : ''}`,
        'data-channel': realm === 'global' ? 'workbuddy-ai' : 'workbuddy',
        'data-state': channelOff ? 'closed' : connected ? 'connected' : 'disconnected',
        'data-workbuddy-billing': realm,
        style: { '--chan-accent': realm === 'global' ? '#7c5cff' : '#2f9e6b' },
      },
      h('div', { className: 'ofm_chanhead' },
        h('span', { className: 'ofm_chanlogo', 'aria-hidden': 'true' }, 'WB'),
        h('span', { className: 'ofm_chanid' },
          h('b', null, 'WorkBuddy'),
          h('span', null, edition)),
        h('span', { className: 'ofm_chanstate' },
          h('span', { className: `ofm_dot ${channelOff ? 'err' : connected ? 'ok' : ''}` }),
          channelOff ? t('chan.state.closed') : connected ? t('chan.state.on') : t('chan.state.off')),
        h(Switch, {
          checked: !channelOff,
          label: t('chan.providerSwitch'),
          disabled: busy !== '' || state.status !== 'ready',
          onChange: () => { void toggleChannel() },
        })),
      h('p', { className: 'ofm_note' }, realm === 'global' ? t('wb.noteGlobal') : t('wb.noteCn')),
      h('div', { className: 'ofm_chanmeta' },
        h('span', null, `${t('chan.meta.accounts')} `, h('b', null, String(connectedAccounts))),
        h('span', null, `${t('wb.credits')} `, h('b', null, creditsLine)),
        checkin === null || checkin === undefined
          ? null
          : h('span', { className: 'ofm_creditsummary' }, checkinLine),
        credits?.expiringSoon > 0
          ? h('span', { className: 'ofm_note' }, t('wb.expiring').replace('{n}', String(credits.expiringSoon)))
          : null),
      h('div', { className: 'ofm_directoryactions' },
        h('span', { className: 'ofm_id' }, realm === 'global' ? 'workbuddy-ai' : 'workbuddy'),
        h('button', {
          type: 'button',
          className: `ofm_btn ${connected || expanded ? 'ghost' : 'primary'}`,
          disabled: busy === 'login',
          'aria-expanded': expanded,
          'aria-controls': `ofm-workbuddy-${realm}`,
          onClick: () => {
            if (expanded) { setExpanded(false); return }
            setExpanded(true)
            if (!connected) void startLogin()
          },
        }, expanded ? t('chan.collapse') : connected ? t('chan.manage') : t('chan.connect'))),
      expanded ? h('div', { className: 'ofm_directorydetail', id: `ofm-workbuddy-${realm}` },
        checkin === null || checkin === undefined
          ? null
          : h('p', { className: 'ofm_note' }, checkinLine),
        credits !== null && credits !== undefined && Array.isArray(credits.packages) && credits.packages.length > 0
          ? h('div', { className: 'ofm_tags' }, credits.packages.slice(0, 6).map((pack, index) => h('span', {
            key: `${pack.packageName}-${index}`, className: 'ofm_tag',
          }, `${pack.packageName} ${pack.remain}/${pack.size}`)))
          : null,
        h('div', { className: 'ofm_row', style: { flexWrap: 'wrap' } },
          h('span', { className: 'ofm_note' }, t('wb.accounts')),
          connectedAccounts > 0
            ? data.accounts.map(account => h('span', { key: account.id, className: 'ofm_tag' },
              account.label === '' ? account.id : account.label,
              h('button', {
                type: 'button', className: 'ofm_linkbtn', disabled: busy !== '',
                onClick: () => { void removeAccount(account.id) },
              }, t('wb.remove'))))
            : h('span', { className: 'ofm_note' }, t('wb.accountsNone')),
          h(Button, {
            kind: 'ghost', disabled: busy !== '' || login !== null, 'aria-busy': busy === 'login' ? 'true' : undefined,
            onClick: startLogin,
          }, busy === 'login' ? t('wb.adding') : t('wb.add'))),
        h('div', { className: 'ofm_row' },
          h(Button, {
            kind: 'primary', disabled: busy !== '' || checkin?.todayCheckedIn === true || checkin?.active !== true,
            onClick: claim,
          }, busy === 'claim' ? t('wb.claiming') : t('wb.claim')),
          h(Button, { kind: 'ghost', disabled: busy !== '', onClick: load }, t('wb.refresh')),
          auto === undefined || auto === null ? null : h('label', { className: 'ofm_note', style: { display: 'inline-flex', alignItems: 'center', gap: 8 } },
            h(Switch, { checked: auto.enabled === true, disabled: busy !== '', label: t('wb.auto'), onChange: () => { void setAuto(auto.enabled !== true) } }),
            t('wb.auto')),
          h('span', { className: 'ofm_note' },
            auto?.lastResult === '' || auto?.lastResult === undefined
              ? t('wb.lastNever')
              : t('wb.last').replace('{result}', auto.lastResult))),
        h('p', { className: 'ofm_note' }, t('wb.autoHint')),
        notice === '' ? null : h('p', { className: 'ofm_note' }, notice)) : null)
    }

    /**
     * 聚合渠道: the registry, the configured providers and their editors.
     *
     * The catalog is read from the summary the shell already holds, so the
     * "contributes N models" line is the picker's own view rather than a second
     * derivation — and every write asks the shell to re-read it, because saving a
     * provider changes what the model picker offers.
     */
    function AggregatePage(props) {
      const { t, summary } = props
      const panel = usePanel(() => api('/providers'), [])
      const [adding, setAdding] = useState(false)
      const [draft, setDraft] = useState(null)
      const [query, setQuery] = useState('')
      const [category, setCategory] = useState('')
      const [filter, setFilter] = useState('')
      const catalog = summary?.data?.catalog ?? []
      const registry = panel.data?.registry ?? []
      const configured = panel.data?.configured?.providers ?? {}
      const categories = AGG_CATEGORY(t)

      const afterWrite = (aggregate, provider, isNew) => {
        if (aggregate !== undefined && aggregate !== null) panel.patch({ configured: aggregate })
        if (isNew) { setAdding(false); setDraft(null) }
        summary?.reload?.()
        showToast({ title: t('agg.saved'), body: t('agg.savedBody').replace('{name}', provider.name), holdMs: 3600 })
      }
      const afterRemove = (aggregate, provider) => {
        if (aggregate !== undefined && aggregate !== null) panel.patch({ configured: aggregate })
        if (draft?.id === provider.id) setDraft(null)
        summary?.reload?.()
        showToast({ title: t('agg.saved'), body: t('agg.removedBody').replace('{name}', provider.name), holdMs: 3600 })
      }
      const afterDiscover = () => { panel.reload(); summary?.reload?.() }

      const needle = query.trim().toLowerCase()
      const configuredCount = registry.filter(provider => configured[provider.id] !== undefined).length
      const rows = registry
        .map(provider => ({ id: provider.id, provider, state: configured[provider.id] }))
        .filter(row => category === '' || row.provider.category === category)
        .filter(row => filter === '' || (filter === 'unconfigured' ? row.state === undefined
          : filter === 'disabled' ? row.state?.enabled === false : row.state !== undefined))
        .filter(row => needle === '' || `${row.id} ${row.provider.name}`.toLowerCase().includes(needle))

      return h('div', { className: 'ofm_page' },
        h('header', { className: 'ofm_directoryhero' },
          h('div', { className: 'ofm_pagehead' },
            h('div', { className: 'ofm_pagetitle' }, h('h2', null, t('agg.title')), h('p', { className: 'ofm_pagesub' }, t('agg.sub'))),
          h('div', { className: 'ofm_pills' },
            h(EffectBadge, { t, kind: 'nextRequest' }),
            h(Pill, null, t('agg.registryCount').replace('{n}', String(registry.length))),
            h(Pill, { strong: true }, t('agg.configuredCount').replace('{n}', String(configuredCount))))),
          h(Button, {
            kind: adding ? 'ghost' : 'primary',
            onClick: () => { setAdding(value => !value); setDraft(null) },
          }, adding ? t('agg.cancel') : t('agg.addProvider'))),
        panel.status === 'loading' ? h(PanelSkeleton) : null,
        panel.status === 'error'
          ? h(PanelError, { t, title: t('agg.loadFailed'), message: panel.error, onRetry: panel.reload })
          : null,
        panel.status === 'ready'
          ? h(Fragment, null,
            draft !== null
              ? h('div', { className: 'ofm_panel ofm_rise' },
                h('div', { className: 'ofm_paneltitle' }, draft.name, h('span', { className: 'ofm_sec_hint' }, draft.id)),
                h(ProviderEditor, {
                  key: draft.id, t, provider: draft, state: configured[draft.id], contributions: contributedBy(catalog, draft.id),
                  onSaved: afterWrite, onRemoved: afterRemove, onChanged: afterDiscover,
                }))
              : adding
                ? h(ProviderPicker, { t, registry, onPick: setDraft })
                : null,
            h(Section, { title: t('agg.configuredTitle'), hint: t('agg.configuredHint') },
              h('div', { className: 'ofm_directorytools' },
                h('label', null, t('agg.search'),
                  h('input', { className: 'ofm_input', type: 'search', value: query, placeholder: t('agg.search'), onChange: event => setQuery(event.target.value) })),
                h('label', null, t('agg.filterCategory'),
                  h('select', { className: 'ofm_input', 'aria-label': t('agg.filterCategory'), value: category, onChange: event => setCategory(event.target.value) },
                    h('option', { value: '' }, t('agg.filterAll')),
                    Object.keys(categories).map(id => h('option', { key: id, value: id }, categories[id])))),
                h('label', null, t('chan.filterStatus'),
                  h('select', { className: 'ofm_input', 'aria-label': t('chan.filterStatus'), value: filter, onChange: event => setFilter(event.target.value) },
                    h('option', { value: '' }, t('agg.filterAll')),
                    h('option', { value: 'configured' }, t('agg.configured')),
                    h('option', { value: 'unconfigured' }, t('agg.unconfigured')),
                    h('option', { value: 'disabled' }, t('agg.disabled'))))),
              h('div', { className: 'ofm_directorycount', role: 'status' },
                t('agg.showing').replace('{shown}', String(rows.length)).replace('{total}', String(registry.length))),
              registry.length === 0
                ? h('div', { className: 'ofm_panel' },
                  h('div', { className: 'ofm_paneltitle' }, t('agg.empty')),
                  h('p', { className: 'ofm_note' }, t('agg.emptyHint')))
                : rows.length === 0
                  ? h('p', { className: 'ofm_note' }, t('agg.filterEmpty'))
                  : h('div', { className: 'ofm_directory' }, rows.map(row => h(ProviderCard, {
                    key: row.id, t, provider: row.provider, state: row.state,
                    contributions: contributedBy(catalog, row.id),
                    onSaved: afterWrite, onRemoved: afterRemove, onChanged: afterDiscover,
                  })))))
          : null)
    }

