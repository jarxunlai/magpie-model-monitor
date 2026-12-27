(async () => {
  await magpie.ready;
  const opts = (await magpie.options.get()) || {};
  if (!opts.authToken) {
    const authToken = Array.from(crypto.getRandomValues(new Uint8Array(32)), (v) =>
      v.toString(16).padStart(2, '0'),
    ).join('');
    await magpie.options.set({ ...opts, authToken });
    await new Promise((resolve) => setTimeout(resolve, 1200));
    location.reload();
    return;
  }
  const port = Number(opts.port || 4399);
  if (!/^[a-f0-9]{64}$/.test(opts.authToken) || !Number.isInteger(port) || port < 1024 || port > 65535)
    throw Error();
  const dst = magpie.service
    ? new URL(magpie.service, location.href)
    : new URL('http://127.0.0.1:' + port + '/');
  if (magpie.service && dst.origin !== new URL(location.href).origin) throw Error();
  dst.hash = new URLSearchParams({
    token: opts.authToken,
    dark: magpie.theme?.dark ? '1' : '0',
    palette: JSON.stringify(magpie.theme?.tokens || {}),
  }).toString();
  location.replace(dst.href);
})().catch(() => {
  document.getElementById('status').textContent = '连接失败，请检查插件端口和配对选项。';
});
