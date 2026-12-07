/** Extensiones RAW soportadas por LibRaw (DNG de celulares y RAW de cámaras). */
export const RAW_EXT = /\.(dng|cr2|cr3|crw|nef|nrw|arw|srf|sr2|raf|orf|rw2|pef|srw|3fr|iiq|erf|kdc|mos|mrw|x3f|rwl|raw)$/i;

export const isRaw = (name: string) => RAW_EXT.test(name);
