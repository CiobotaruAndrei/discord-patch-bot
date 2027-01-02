"use strict";

export interface DealsSourcePort {
  sweepEnrichedCache: () => void;
}

export interface SourcePorts {
  deals: DealsSourcePort;
}
