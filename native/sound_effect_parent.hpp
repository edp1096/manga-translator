#pragma once

#include "layout.hpp"

namespace sound_effect_parent {
namespace detail {
using Box = std::array<int, 4>;

inline bool valid_mask(const Region& region) {
    return region.mask_side >= 3 && region.mask_side <= 512 &&
        region.mask.size() == size_t(region.mask_side) * region.mask_side;
}

inline bool contains_sample(const Box& box, double x, double y) {
    return x >= box[0] && x < box[2] && y >= box[1] && y < box[3];
}

inline bool split_covers_parent(const Region& parent, const Region& first,
                               const Region& second, int width, int height) {
    for (int axis = 0; axis < 2; ++axis) {
        const int cross = 1 - axis;
        const Box& near_box = first.box[axis] <= second.box[axis] ? first.box : second.box;
        const Box& far_box = first.box[axis] <= second.box[axis] ? second.box : first.box;
        const int band_size = std::max(near_box[cross + 2] - near_box[cross],
                                       far_box[cross + 2] - far_box[cross]);
        const int band_overlap = std::min(near_box[cross + 2], far_box[cross + 2]) -
                                 std::max(near_box[cross], far_box[cross]);
        if (far_box[axis] - near_box[axis + 2] < band_size || band_overlap < .5 * band_size)
            continue;

        size_t total = 0, first_hits = 0, second_hits = 0;
        const int side = parent.mask_side;
        for (size_t cell = 0; cell < parent.mask.size(); ++cell) {
            if (!parent.mask[cell]) continue;
            const double x = (cell % side + .5) * width / side;
            const double y = (cell / side + .5) * height / side;
            if (!contains_sample(parent.box, x, y)) continue;
            const double position = axis == 0 ? x : y;
            if (position >= near_box[axis + 2] && position < far_box[axis]) return false;
            ++total;
            first_hits += first.mask[cell] && contains_sample(first.box, x, y);
            second_hits += second.mask[cell] && contains_sample(second.box, x, y);
        }

        // The gap makes these clipped contributions disjoint.
        return total && (first_hits + second_hits) * 100 >= total * 94 &&
            first_hits * 10 >= total && second_hits * 10 >= total;
    }
    return false;
}
}  // namespace detail

// Run on a page's detector candidates before OCR. Protected boxes match exactly.
inline size_t suppress(std::vector<Region>& regions, int width, int height,
                       const std::vector<std::array<int, 4>>& protected_boxes = {}) {
    if (width <= 0 || height <= 0) return 0;

    auto eligible = [&](const Region& region) {
        const auto& box = region.box;
        return region.cls == 1 && std::isfinite(region.score) && region.score <= 1.f &&
            box[0] >= 0 && box[1] >= 0 && box[2] <= width && box[3] <= height &&
            box[2] > box[0] && box[3] > box[1] && detail::valid_mask(region) &&
            std::find(protected_boxes.begin(), protected_boxes.end(), box) == protected_boxes.end();
    };

    std::vector<const Region*> owners;
    for (const auto& region : regions) {
        if (region.score >= .40f && eligible(region)) owners.push_back(&region);
    }

    auto is_parent = [&](const Region& parent) {
        if (!(parent.score >= .20f && parent.score <= .25f) || !eligible(parent))
            return false;

        const int parent_area = area(parent.box);
        std::vector<const Region*> contained;
        for (const Region* owner : owners) {
            if (owner->mask_side != parent.mask_side) continue;
            const int owner_area = area(owner->box);
            if (owner_area >= parent_area ||
                overlap(parent.box, owner->box) < .95 * owner_area) continue;
            for (const Region* other : contained) {
                if (detail::split_covers_parent(parent, *other, *owner, width, height))
                    return true;
            }
            contained.push_back(owner);
        }
        return false;
    };

    // Evaluate every parent before moving any regions referenced by owners.
    std::vector<bool> removed;
    removed.reserve(regions.size());
    for (const auto& region : regions) removed.push_back(is_parent(region));

    size_t kept = 0;
    for (size_t i = 0; i < regions.size(); ++i) {
        if (removed[i]) continue;
        if (kept != i) regions[kept] = std::move(regions[i]);
        ++kept;
    }
    const size_t count = regions.size() - kept;
    regions.resize(kept);
    return count;
}
}  // namespace sound_effect_parent
