{
  for (const [title,language,closeText,terms] of [
    ["功能指南","EN","关闭",["grpcurl","选择空集合","只重跑失败项","定位当前方法","只看差异","⌘⇧T","生产环境"]],
    ["Feature Guide","中文","Close",["grpcurl","empty collections","retry","current method","differences","⌘⇧T","production"]],
  ]) {
    await wait(()=>button(title));
    click(title);
    const field = () => dialog()?.querySelector("input");
    await wait(()=>field() && document.activeElement===field());
    const contains = term => dialog().innerText.toLowerCase().includes(term.toLowerCase());
    for (const term of terms) check(contains(term),"Missing guide entry for "+term);
    check(!contains("help."),"Untranslated help key");
    type(field(),"gRpCuRl");
    await wait(()=>contains("grpcurl") && !contains("⌘⇧T"));
    type(field(),"zzz-no-such-guide-item");
    await wait(()=>!contains("grpcurl"));
    check(dialog().querySelector('[role="status"]')?.innerText.trim(),"Missing help empty state");
    type(field(),"");
    await wait(()=>contains("⌘⇧T"));
    click(closeText,dialog());
    await wait(()=>!dialog());
    click(language);
  }
  await wait(()=>button("功能指南"));
}
