// The DSH loader supplies the same React, popup layer and UI controls as Settings.
globalThis.window.__ModuleLoader__.load({
  id: 'dsh-tokenboo',
  factory(require) {
    const { createElement: h, useEffect, useState, useSyncExternalStore } = require('react')
    const {
      Button,
      IconEyeOutlineRegular,
      IconEyeOffOutlineRegular,
      IconChevronDownOutlineRegular,
      Menu,
      Modal,
      StateDot,
      Tag,
    } = require('@deepseek-ai/dsh-client-ui-primitives')
    const pkg = 'dsh-tokenboo'
    const secondary = {
      fontSize: 13,
      lineHeight: '20px',
      color: 'var(--dsw-alias-label-secondary)',
      margin: 0,
    }
    const hint = { ...secondary, color: 'var(--dsw-alias-label-tertiary)' }
    const row = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, minWidth: 0 }
    const groupStyle = { display: 'grid', gap: 10, minWidth: 0 }
    const cardStyle = {
      padding: '0 16px',
      minWidth: 0,
      border: '0.5px solid var(--dsw-alias-settings-card-stroke)',
      borderRadius: 'var(--dsw-radius-xl)',
      background: 'var(--dsw-alias-settings-card-fill)',
    }
    const divider = '0.5px solid var(--dsw-alias-border-l2)'

    function group(title, ...children) {
      return h(
        'section',
        { style: groupStyle },
        h('h3', { style: { margin: 0, fontSize: 13, lineHeight: '22px', fontWeight: 500 } }, title),
        h('div', { style: cardStyle }, ...children),
      )
    }

    function readPrivate(field, signal) {
      const url = new URL('/api/tokenboo/' + field, document.baseURI).href
      const transport = globalThis.__DSH_TRANSPORT__
      const init = { method: 'POST', credentials: 'same-origin', signal, redirect: 'error' }
      return transport?.fetch ? transport.fetch(url, init) : fetch(url, init)
    }

    function Balance({ tr, disabled }) {
      const [result, setResult] = useState(null)
      const [revision, refresh] = useState(0)
      useEffect(() => {
        const controller = new AbortController()
        async function read() {
          try {
            const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(16000)])
            const res = await readPrivate('balance', signal)
            if (controller.signal.aborted) return
            if (res.status === 403) return setResult('consent')
            if (!res.ok) throw Error()
            const { amount } = await res.json()
            if (typeof amount !== 'string' || !/^-?¥\d+\.\d{2}$/.test(amount)) throw Error()
            if (!controller.signal.aborted) setResult(amount)
          } catch {
            if (!controller.signal.aborted) setResult('failed')
          }
        }
        read()
        return () => controller.abort()
      }, [revision])
      const status = result === 'consent'
        ? tr('Reconnect to share your balance', '重新登录后可查看余额')
        : result === 'failed' ? tr('Balance unavailable', '暂时无法获取') : result || '…'
      return h(
        'div',
        { style: { ...row, borderTop: divider, padding: '12px 0' } },
        h('span', null, tr('Account balance', '账号余额')),
        h('span', { role: 'status', style: { marginLeft: 'auto', fontVariantNumeric: 'tabular-nums' } }, status),
        h(Button, {
          size: 'sm',
          variant: 'outline',
          disabled: disabled || !result,
          onClick: () => { setResult(null); refresh((n) => n + 1) },
        }, tr('Refresh balance', '刷新余额')),
      )
    }

    function Phone({ masked, tr }) {
      const [phone, setPhone] = useState('')
      const [loading, setLoading] = useState(false)
      const [error, setError] = useState(false)
      useEffect(() => {
        if (!phone) return
        const hide = () => setPhone('')
        const timer = setTimeout(hide, 30000)
        window.addEventListener('blur', hide)
        return () => {
          clearTimeout(timer)
          window.removeEventListener('blur', hide)
        }
      }, [phone])
      async function toggle() {
        if (phone) return setPhone('')
        if (loading) return
        setLoading(true)
        setError(false)
        try {
          const res = await readPrivate('phone', AbortSignal.timeout(10000))
          if (!res.ok) throw Error()
          const data = await res.json()
          if (
            typeof data.phone !== 'string' ||
            !/^1\d{10}$/.test(data.phone) ||
            data.phone.slice(0, 3) + '****' + data.phone.slice(7) !== masked
          )
            throw Error()
          setPhone(data.phone)
        } catch {
          setError(true)
        } finally {
          setLoading(false)
        }
      }
      const label = phone ? tr('Hide phone number', '隐藏手机号') : tr('Show phone number', '查看手机号')
      return h(
        'div',
        { style: { ...row, gap: 6, fontVariantNumeric: 'tabular-nums' } },
        h(StateDot, { state: 'done' }),
        h('span', null, phone || masked),
        /^1\d{2}\*{4}\d{4}$/.test(masked) &&
          h(Button, {
            size: 'sm',
            variant: 'ghost',
            disabled: loading,
            'aria-label': label,
            title: label,
            'aria-pressed': !!phone,
            onClick: toggle,
            style: { color: secondary.color },
            icon: h(phone ? IconEyeOffOutlineRegular : IconEyeOutlineRegular, { size: 16 }),
          }),
        error &&
          h('span', { role: 'alert', style: secondary }, tr('Retry or refresh', '读取失败，请刷新重试')),
      )
    }

    function Picker({ kind, title, notes, disabled, run, text }) {
      const [open, setOpen] = useState(false)
      const prefix = 'model-' + kind + ':'
      const options = notes.filter((note) => note.button?.command.operation?.startsWith(prefix))
      const items = options.map((note) => ({ id: note.button.command.operation, label: text(note.text) }))
      const selected = items[options.findIndex((note) => note.button.variant === 'primary')]
      if (!selected) return null
      function choose(id) {
        setOpen(false)
        if (id !== selected.id) run(id)
      }
      return h(
        'div',
        { style: { ...row, padding: '14px 0', borderTop: kind === 'video' ? divider : undefined } },
        h('span', null, title),
        h(
          'div',
          { style: { marginLeft: 'auto', minWidth: 0, maxWidth: '100%' } },
          h(Menu, {
            open: open && !disabled,
            items,
            selectedId: selected.id,
            align: 'end',
            portal: true,
            minWidthFromAnchor: true,
            autoFocus: true,
            maxVisibleRows: 8,
            onClose: () => setOpen(false),
            onSelect: choose,
            anchor: h(
              Button,
              {
                variant: 'toolbar',
                disabled,
                'aria-label': title + ' · ' + selected.label,
                'aria-haspopup': 'menu',
                'aria-expanded': open && !disabled,
                onClick: () => setOpen(!open),
                style: { maxWidth: 'min(270px, 72vw)', justifyContent: 'space-between' },
              },
              h(
                'span',
                { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
                selected.label,
              ),
              h(IconChevronDownOutlineRegular, { size: 14 }),
            ),
          }),
        ),
      )
    }

    function Connected({ entry, linked, start, tr, text }) {
      const [confirm, setConfirm] = useState(null)
      const [busy, setBusy] = useState(false)
      const [failed, setFailed] = useState(false)
      const { display } = entry
      const disabled = !linked || busy || !!entry.operation
      async function run(operation) {
        if (disabled) return
        setBusy(true)
        setFailed(false)
        try {
          const answer = await start(operation)
          setFailed(!answer.ok)
        } catch {
          setFailed(true)
        } finally {
          setBusy(false)
        }
      }
      const close = () => setConfirm(null)
      const masked = text(display.status)
      const button = (label, onClick, variant = 'outline') =>
        h(
          Button,
          {
            key: label,
            size: 'sm',
            variant,
            disabled,
            onClick,
          },
          label,
        )
      const error = display.failure
        ? text(display.failure.text)
        : failed || !linked
          ? tr('Could not update the connection. Try again.', '连接异常，请重试。')
          : ''
      return h(
        'div',
        { style: { display: 'grid', gap: 24, minWidth: 0, fontSize: 14, lineHeight: '22px' } },
        group(
          text(entry.copy.title),
          h(
            'div',
            { style: { display: 'grid', gap: 6, padding: '14px 0' } },
            h(
              'div',
              { style: row },
              h(Phone, { masked, tr, key: masked }),
              h(
                'div',
                { style: { ...row, marginLeft: 'auto' } },
                display.buttons.map((item) =>
                  button(text(item.label), () =>
                    item.confirm ? setConfirm(item) : run(item.command.operation),
                  ),
                ),
              ),
            ),
            h('p', { style: secondary }, text(display.detail)),
            h('p', { style: hint }, text(entry.copy.hint)),
          ),
          h(Balance, { tr, disabled, key: masked }),
        ),
        group(
          tr('Media models', '图片与视频'),
          ...['image', 'video'].map((kind) =>
            h(Picker, {
              key: kind,
              kind,
              title: kind === 'image' ? tr('Image model', '图片模型') : tr('Video model', '视频模型'),
              notes: display.notes,
              disabled,
              run,
              text,
            }),
          ),
        ),
        error &&
          h(
            'p',
            { role: 'alert', style: { ...secondary, color: 'var(--dsw-alias-state-error-primary)' } },
            error,
          ),
        ...display.notes
          .filter((note) => !note.button)
          .map((note) =>
            h(
              'p',
              {
                key: text(note.text),
                style: { ...secondary, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text' },
              },
              text(note.text),
            ),
          ),
        confirm &&
          h(
            Modal,
            {
              open: true,
              title: text(confirm.confirm.title),
              closeLabel: tr('Close', '关闭'),
              onClose: close,
              footer: [
                button(tr('Cancel', '取消'), close, 'ghost'),
                button(
                  text(confirm.confirm.label),
                  () => {
                    close()
                    run(confirm.command.operation)
                  },
                  'primary',
                ),
              ],
            },
            h('p', null, text(confirm.confirm.body)),
          ),
      )
    }

    return {
      inject: ['slots', 'locale', 'remote', 'remote:connectorAccounts'],
      apply(ctx) {
        const remote = ctx.remote.connectorAccounts
        const text = (value) => ctx.locale.resolveText(value)
        const tr = (en, zh) => text({ en, zh })
        const title = () => tr('Tokenboo', 'Tokenboo 拓普')
        const start = (operation) => remote.start(pkg, operation)
        const subscribers = new Set()
        let state = { linked: false }
        function update(next) {
          state = next
          for (const fn of subscribers) fn()
        }
        function subscribe(fn) {
          subscribers.add(fn)
          return () => subscribers.delete(fn)
        }
        const useAccount = () => useSyncExternalStore(subscribe, () => state)
        const stream = ctx.remote.$stream({
          name: 'Tokenboo settings',
          open: (signal) => remote.watch(signal),
          ended: () => new Error('Tokenboo account stream ended'),
          carrierFailed: () => update({ ...state, linked: false }),
        })
        let disposed = false
        async function observe() {
          try {
            for await (const item of stream) {
              if (disposed) return
              update({ linked: true, entry: item.value.accounts.find((account) => account.key === pkg) })
              item.accept()
            }
          } catch {
            if (!disposed) update({ ...state, linked: false })
          }
        }
        const observing = observe()
        ctx.effect(() => async () => {
          disposed = true
          await stream.dispose()
          await observing
        })
        function Section({ renderFactorySlot, view }) {
          const { entry, linked } = useAccount()
          return h(
            'div',
            { style: { display: 'grid', gap: 24, minWidth: 0, padding: '8px 0' } },
            view !== 'page' &&
              h('h2', { style: { fontSize: 18, fontWeight: 500, lineHeight: '28px', margin: 0 } }, title()),
            entry?.display.phase === 'connected'
              ? h(Connected, { entry, linked, start, tr, text })
              : renderFactorySlot('connector.account', { account: pkg, presentation: 'section' }),
          )
        }
        function Badge({ subject }) {
          const { entry } = useAccount()
          if (subject.pkg?.name !== pkg || !subject.pkg.enabled || !entry?.display.badge) return null
          return h(Tag, { tone: 'success' }, text(entry.display.badge))
        }
        function Activation({ onDismiss, onOpenDetails }) {
          const { entry } = useAccount()
          const phase = entry?.display.phase
          useEffect(() => {
            if (phase === 'connected' || phase === 'unavailable') onDismiss()
          }, [phase, onDismiss])
          if (phase !== 'disconnected') return null
          return h(
            Modal,
            {
              open: true,
              title: text(entry.copy.activation.title),
              closeLabel: tr('Close', '关闭'),
              onClose: onDismiss,
              footer: h(
                Button,
                { variant: 'primary', onClick: onOpenDetails },
                tr('Open settings', '打开设置'),
              ),
            },
            h('p', null, text(entry.copy.hint)),
          )
        }
        const register = (name, options, component) =>
          ctx.slots.inject(name, () => ctx.slots.register({ name, ...options }, component))
        register('settings.section', { id: pkg, order: 30, label: title }, Section)
        register('plugins.bundle.config', { key: pkg }, Section)
        register('plugins.bundle.activation', { key: pkg }, Activation)
        register('plugins.detail.badge', { id: pkg }, Badge)
      },
    }
  },
})
