export const VECTORIZE_METADATA_INDEX = "acl_group";
const VECTORIZE_FILTER_MAX_BYTES = 2048;

class VectorizeContractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VectorizeContractError";
  }
}

export type VectorizeQuery = {
  namespace?: string;
  filter?: Record<string, unknown>;
};

export function assertVectorizeQuery(query: VectorizeQuery): void {
  if (!query.namespace) {
    throw new VectorizeContractError("Vectorize query requires a generation namespace");
  }
  if (!query.filter || query.filter[VECTORIZE_METADATA_INDEX] == null) {
    throw new VectorizeContractError("Vectorize query requires an acl_group metadata filter");
  }
}

export function assertFilterSize(serialized: string): void {
  const bytes = new TextEncoder().encode(serialized).byteLength;
  if (bytes >= VECTORIZE_FILTER_MAX_BYTES) {
    throw new VectorizeContractError("serialized Vectorize filter is 2048 bytes or more");
  }
}
