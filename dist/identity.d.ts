export interface IPv4Selection {
    address: string;
    interfaceName: string;
}
export declare function stableId(input: string): string;
export declare function stableMac(input: string): string;
export declare function selectIPv4(override?: string): string;
export declare function selectIPv4Interface(override?: string): IPv4Selection;
