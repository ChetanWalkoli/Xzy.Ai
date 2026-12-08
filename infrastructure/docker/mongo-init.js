const targetHost = "127.0.0.1:27018";

try {
  const cfg = rs.conf();
  if (cfg.members[0] && cfg.members[0].host !== targetHost) {
    print(`Updating rs0 member host to ${targetHost}...`);
    cfg.members[0].host = targetHost;
    rs.reconfig(cfg, { force: true });
  } else {
    print("Replica set rs0 already configured.");
  }
} catch {
  print("Initializing MongoDB replica set rs0...");
  rs.initiate({
    _id: "rs0",
    members: [{ _id: 0, host: targetHost }]
  });
}
