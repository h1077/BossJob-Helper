// Vue belongs to the page world. Return only the selected contact's identity.
(function () {
  document.addEventListener('boss-ext-read-chat-identity', event => {
    const selected = document.querySelector('.user-list-content .friend-content.selected');
    if (!selected || event.target !== selected) return;
    let node = selected;
    for (let level = 0; node && level < 3; level++, node = node.parentElement) {
      const vm = node.__vue__;
      const source = vm?.source || vm?.$props?.source || vm?._props?.source;
      const scalar = value => (typeof value === 'string' || typeof value === 'number')
        ? String(value).trim().slice(0, 240) : '';
      const recruiterId = scalar(source?.uid);
      const jobId = scalar(source?.encryptJobId);
      if (recruiterId && jobId) {
        selected.setAttribute('data-boss-ext-chat-identity', JSON.stringify({
          recruiterId, jobId,
          companyName: scalar(source.brandName),
          companyId: scalar(source.encryptBrandId), city: scalar(source.jobCityName),
          positionName: scalar(source.jobName),
          hrName: scalar(source.name),
        }));
        return;
      }
    }
  }, true);
})();
