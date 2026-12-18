export function wirePath(left, top, x, y, bend = Math.max(55, Math.abs(x - left) * 0.5)) {
  return `M${left} ${top} C${left + bend} ${top} ${x - bend} ${y} ${x} ${y}`;
}

// Preserve path elements and their animation during a drag. Update geometry
// by position in the ordered edge list. The temporary wire always comes last.
// A target may name the collection port it leaves from; the port's own top
// offset keeps every wire attached to its row instead of the card center.
export function createWireRenderer(svg) {
  const paths = [];
  return function render(nodes, element, busy, pending, artifacts = []) {
    const sources = new Map();
    for (const node of nodes || []) if (node) sources.set(node.id, node);
    for (const artifact of Array.isArray(artifacts) ? artifacts : []) {
      if (artifact && !sources.has(artifact.id)) sources.set(artifact.id, artifact);
    }
    const curves = [];
    const portOffset = (source, card, port) => {
      if (!port) return card.offsetHeight / 2;
      const dot =
        card.querySelector(`[data-port-id="${port}"]`) ||
        card.querySelector(`[data-wb-port="${port}"]`);
      if (!dot) return card.offsetHeight / 2;
      // Measure on screen so padding and canvas zoom cancel out, then convert
      // back to board units with the card's scale ratio.
      const box = card.getBoundingClientRect();
      const spot = dot.getBoundingClientRect();
      const scale = card.offsetHeight ? box.height / card.offsetHeight : 1;
      return scale ? (spot.top + spot.height / 2 - box.top) / scale : card.offsetHeight / 2;
    };
    function curve(source, x, y, live = false, port = "") {
      let origin = source;
      let originPort = port;
      let card = element(source);
      if (source?.artifact === true && typeof source.sourceNodeId === "string") {
        // An artifact has no card/geometry of its own: draw from the same row
        // on its owner whitebox card using the shared portOffset measurement.
        origin = sources.get(source.sourceNodeId);
        card = origin ? element(origin) : null;
        originPort = source.id;
      }
      if (!origin || !card) return;
      const top = origin.y + portOffset(origin, card, originPort);
      curves.push({
        d: wirePath(origin.x + card.offsetWidth, top, x, y),
        live: Boolean(live),
      });
    }
    for (const target of nodes) {
      if (!target.links?.length) continue;
      const card = element(target);
      if (!card) continue;
      const y = target.y + card.offsetHeight / 2;
      for (const id of target.links) {
        const source = sources.get(id);
        const origin = source?.artifact === true ? sources.get(source.sourceNodeId) : source;
        if (source && origin && element(origin)) {
          curve(
            source,
            target.x,
            y,
            busy(target) || busy(source) || busy(origin),
            target.port || "",
          );
        }
      }
    }
    const pendingNode = pending?.n;
    const pendingOwner =
      pendingNode?.artifact === true ? sources.get(pendingNode.sourceNodeId) : pendingNode;
    if (pending && pending.x != null && pendingNode && pendingOwner && element(pendingOwner)) {
      const {n,x,y} = pending;
      if (pending.reverse) {
        curves.push({ d: wirePath(x, y, n.x, n.y + element(n).offsetHeight / 2, 70), live: false });
      } else {
        curve(n, x, y, false, pending.port || "");
      }
    }

    // Finish all layout reads before changing any SVG attributes.
    while (paths.length > curves.length) {
      const {base, flow} = paths.pop();
      base.remove();
      flow.remove();
    }
    for (const [i, curve] of curves.entries()) {
      if (!paths[i]) {
        const base = document.createElementNS("http://www.w3.org/2000/svg", "path");
        const flow = document.createElementNS("http://www.w3.org/2000/svg", "path");
        base.classList.add("wireBase");
        flow.classList.add("wireFlow");
        svg.append(base, flow);
        paths.push({base, flow, d: "", live: false});
      }
      const slot = paths[i];
      if (slot.d !== curve.d) {
        slot.base.setAttribute("d", curve.d);
        slot.flow.setAttribute("d", curve.d);
        slot.d = curve.d;
      }
      if (slot.live !== curve.live) {
        slot.flow.classList.toggle("live", curve.live);
        slot.live = curve.live;
      }
    }
  };
}
