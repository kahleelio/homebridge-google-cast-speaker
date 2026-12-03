/** Google Cast's `fn` TXT value is the user-facing device name; `name` is usually an ID slug. */
export function speakerConfigFromCastRecord(record) {
    const ip = record.addresses?.find((address) => /^\d+\.\d+\.\d+\.\d+$/.test(address));
    if (!ip)
        return undefined;
    const friendlyName = record.txt?.fn?.trim() || record.name;
    const stableId = record.txt?.id?.trim() || record.name;
    return { name: friendlyName, ip, port: record.port, id: stableId };
}
//# sourceMappingURL=cast-discovery.js.map