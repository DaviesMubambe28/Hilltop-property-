import {describe,it,expect} from 'vitest';
import {landAreaSqm} from '../src/land-units';

describe('land area normalization',()=>{
  it('converts hectares and acres to square metres',()=>{
    expect(landAreaSqm(2,'hectares')).toBe(20000);
    expect(landAreaSqm(1,'acres')).toBeCloseTo(4046.8564224);
  });
  it('rejects negative and unknown units',()=>{
    expect(landAreaSqm(-1,'sqm')).toBeNull();
    expect(landAreaSqm(1,'chains')).toBeNull();
  });
});
