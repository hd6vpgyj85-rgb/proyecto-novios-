(() => {
  const v = Date.now().toString(36);
  ["./config.js", "./admin.js"].forEach((src) => {
    const el = document.createElement("script");
    el.src = `${src}?v=${v}`;
    el.async = false;
    document.body.appendChild(el);
  });
})();
