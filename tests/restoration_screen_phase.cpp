#include "../native/restoration_screen_phase.hpp"
#include <cassert>
#include <iostream>

enum class Case { blurred, intact, crossing, diagonal, unrelated };

static void check(Case mode) {
    constexpr int w = 232, h = 209;
    const Box bounds{101, 83, 132, 118};
    const int mw = bounds[2] - bounds[0], mh = bounds[3] - bounds[1];
    PageImage page{w, h, std::vector<uint8_t>(w*h*3)};
    RestorationMask mask;
    mask.bounds = bounds;
    mask.margin = 3;
    mask.pixels.resize(mw*mh);
    std::vector<uint8_t> ground(w*h), rgba(w*h*4);
    for (int y = 0; y < h; ++y) {
        for (int x = 0; x < w; ++x) {
            const int i = y*w + x;
            uint32_t z = mode == Case::unrelated ? i+1 : 1+(x%16)+16*(y%16);
            z *= 2654435761u;
            z ^= z >> 16;
            z *= 2246822519u;
            z ^= z >> 13;
            const bool line = (mode == Case::crossing && std::abs(y-99)<=1) ||
                              (mode == Case::diagonal && std::abs(y-x+14)<=1);
            ground[i] = line ? (mode == Case::crossing ? 12 : 235) : 54+z%149;
            const bool in = x>=bounds[0] && y>=bounds[1] && x<bounds[2] && y<bounds[3];
            const bool ink = in && (x<bounds[0]+13 || y>bounds[1]+9);
            if (ink) {
                mask.pixels[(y-bounds[1])*mw+x-bounds[0]] = 1;
                ++mask.count;
            }
            const bool opaque = ink && !(x==bounds[0] && y==bounds[1]);
            const bool foreign = x==bounds[0]-9 && y==bounds[1]+5;
            std::fill_n(page.rgb.data()+3*i, 3, ink ? 250 : ground[i]);
            std::fill_n(rgba.data()+4*i, 3, mode==Case::intact || line ? ground[i] : 128);
            rgba[4*i+3] = opaque || foreign ? 255 : 0;
        }
    }
    const auto before = rgba;
    const auto changed = restoration_screen_phase::correct(page, mask, rgba);
    int oldError=0, newError=0, observed=0;
    for (int y=0; y<h; ++y) for (int x=0; x<w; ++x) {
        const int i = y*w+x;
        assert(before[4*i+3] == rgba[4*i+3]);
        if (before[4*i] == rgba[4*i]) continue;
        assert(rgba[4*i+3] && x>=bounds[0] && x<bounds[2] && y>=bounds[1] && y<bounds[3]);
        assert(mask.pixels[(y-bounds[1])*mw+x-bounds[0]]);
        oldError += std::abs(before[4*i]-ground[i]);
        newError += std::abs(rgba[4*i]-ground[i]);
        ++observed;
    }
    assert(size_t(observed) == changed);
    if (mode == Case::blurred) {
        assert(changed > mask.count/2 && newError < oldError);
    } else {
        assert(rgba == before);
    }
}

int main() {
    for (Case mode : {Case::blurred, Case::intact, Case::crossing, Case::diagonal, Case::unrelated})
        check(mode);
    std::cout << "Phase transfer, intact texture, two crossing lines, unrelated phase and ownership passed\n";
}
