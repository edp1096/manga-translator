#include <algorithm>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <random>
#include <stdexcept>
#include <string>
#include <vector>

#include "../native/clean_delta.hpp"

namespace {
namespace fs = std::filesystem;
using Bytes = std::vector<std::uint8_t>;
using Word = std::uint32_t;

void check(bool ok, const std::string& message) {
    if (!ok) throw std::runtime_error(message);
}

struct Fixture {
    fs::path folder;

    Fixture() {
        std::random_device random;
        for (int i = 0; i < 16; ++i) {
            folder = fs::temp_directory_path() / ("clean-delta-" + std::to_string(random()));
            if (fs::create_directory(folder)) return;
        }
        throw std::runtime_error("cannot create private fixture directory");
    }

    ~Fixture() {
        std::error_code ignored;
        fs::remove_all(folder, ignored);
    }

    void original_size(std::size_t size) const {
        const auto path = folder / "original.png";
        std::ofstream(path, std::ios::binary).close();
        fs::resize_file(path, size);
    }
};

void write_file(const fs::path& path, const Bytes& bytes) {
    std::ofstream out(path, std::ios::binary);
    out.exceptions(std::ios::failbit | std::ios::badbit);
    if (!bytes.empty())
        out.write(reinterpret_cast<const char*>(bytes.data()), bytes.size());
    out.close();
}

void word(Bytes& bytes, Word value) {
    for (int shift = 0; shift < 32; shift += 8)
        bytes.push_back(static_cast<std::uint8_t>(value >> shift));
}

Bytes header(Word w = 3, Word h = 2) {
    Bytes bytes{'M', 'C', 'D', '1'};
    word(bytes, w);
    word(bytes, h);
    return bytes;
}

void run(Bytes& bytes, Word start, Word count, const Bytes& payload) {
    word(bytes, start);
    word(bytes, count);
    bytes.insert(bytes.end(), payload.begin(), payload.end());
}

void seal(Bytes& bytes) {
    Word hash = 2166136261u;
    for (auto byte : bytes) hash = (hash ^ byte) * 16777619u;
    word(bytes, hash);
}

void round_trip() {
    Fixture tmp;
    const auto path = tmp.folder / "cleaned.delta";
    const Bytes original(18, 42);
    const Bytes cleaned{42,42,42, 42,42,42, 0,42,255,
                        42,0,42, 42,42,42, 42,42,0};
    auto expected = header();
    run(expected, 2, 2, {0,42,255, 42,0,42});
    run(expected, 5, 1, {42,42,0});
    seal(expected);

    for (auto size : {expected.size() - 1, expected.size()}) {
        tmp.original_size(size);
        check(!clean_delta::save(tmp.folder, 3, 2, original, cleaned), "size fallback");
        check(!fs::exists(path), "fallback wrote delta");
    }
    tmp.original_size(expected.size() + 1);
    check(clean_delta::save(tmp.folder, 3, 2, original, cleaned), "sparse save");
    check(fs::file_size(path) == expected.size(), "encoded size");
    Bytes actual(expected.size());
    std::ifstream in(path, std::ios::binary);
    in.read(reinterpret_cast<char*>(actual.data()), actual.size());
    check(in && actual == expected, "MCD1 bytes including cross-row run and checksum");
    in.close();
    auto rgb = original;
    clean_delta::apply(tmp.folder, 3, 2, rgb);
    check(rgb == cleaned, "RGB round trip");

    fs::remove(path);
    tmp.original_size(17);
    check(clean_delta::save(tmp.folder, 3, 2, original, original), "empty delta save");
    check(fs::file_size(path) == 16, "empty delta size");
    clean_delta::apply(tmp.folder, 3, 2, rgb);
    check(rgb == cleaned, "empty delta changed pixels");
}

void malformed() {
    Fixture tmp;
    const auto path = tmp.folder / "cleaned.delta";
    const Bytes original(18, 42);
    auto reject = [&](const char* name, const Bytes& bytes) {
        write_file(path, bytes);
        auto rgb = original;
        try {
            clean_delta::apply(tmp.folder, 3, 2, rgb);
        } catch (const std::exception&) {
            check(rgb == original, std::string("partial update: ") + name);
            return;
        }
        throw std::runtime_error(std::string("accepted ") + name);
    };
    auto invalid = [&](const char* name, Bytes bytes) {
        seal(bytes); // Exercise structural checks independently of checksum failures.
        reject(name, bytes);
    };
    auto bytes = header();
    bytes[3] = '2';
    invalid("wrong magic", bytes);
    invalid("swapped dimensions", header(2, 3));
    invalid("too many pixels", header(40000001, 1));
    invalid("dimension product overflow", header(0x80000003u, 2));
    bytes = header();
    bytes.push_back(0);
    invalid("trailing byte", bytes);
    auto bad_run = [&](const char* name, Word start, Word count, const Bytes& data) {
        auto body = header();
        run(body, 2, 2, Bytes(6, 1));
        run(body, start, count, data);
        invalid(name, body);
    };
    bad_run("zero count", 4, 0, {});
    bad_run("overlap", 3, 1, {1,2,3});
    bad_run("out of order", 0, 1, {1,2,3});
    bad_run("past last pixel", 5, 2, Bytes(6));
    bad_run("start overflow", 0xffffffffu, 1, {1,2,3});
    bad_run("count overflow", 4, 0xffffffffu, {});
    bad_run("short RGB", 5, 1, {1,2});

    bytes = header();
    run(bytes, 1, 1, {1,2,3});
    seal(bytes);
    for (std::size_t i = 0; i < bytes.size(); ++i) {
        bytes[i] ^= 1;
        reject("single bit corruption", bytes);
        bytes[i] ^= 1;
        reject("truncated file", Bytes(bytes.begin(), bytes.begin() + i));
    }
}

void byte_limit() {
    constexpr Word limit = 8u * 1024 * 1024;
    // Header, two run descriptors and checksum consume 32 bytes.
    constexpr Word changed = (limit - 32) / 3;
    constexpr int width = changed + 2;
    Fixture tmp;
    tmp.original_size(limit + 100);
    const auto path = tmp.folder / "cleaned.delta";
    Bytes rgb(width * 3, 0);
    Bytes cleaned(width * 3, 1);
    std::fill_n(cleaned.begin() + 3, 3, 0);
    check(!clean_delta::save(tmp.folder, width, 1, rgb, cleaned), "oversize save");
    check(!fs::exists(path), "oversize file written");
    {
        Bytes bytes;
        bytes.reserve(limit + 3);
        auto prefix = header(width, 1);
        bytes.insert(bytes.end(), prefix.begin(), prefix.end());
        run(bytes, 0, 1, {1,1,1});
        word(bytes, 2);
        word(bytes, changed);
        bytes.resize(limit - 1, 1);
        seal(bytes);
        write_file(path, bytes);
    }
    bool rejected = false;
    try {
        clean_delta::apply(tmp.folder, width, 1, rgb);
    } catch (const std::exception&) {
        rejected = true;
    }
    check(rejected, "accepted validly checksummed oversized file");
    fs::remove(path);
    std::fill_n(cleaned.end() - 3, 3, 0);
    check(clean_delta::save(tmp.folder, width, 1, rgb, cleaned), "exact limit save");
    check(fs::file_size(path) == limit, "exact limit size");
    clean_delta::apply(tmp.folder, width, 1, rgb);
    check(rgb == cleaned, "exact limit round trip");
}
} // namespace

int main() {
    try {
        round_trip();
        malformed();
        byte_limit();
    } catch (const std::exception& error) {
        std::cerr << "clean_delta: " << error.what() << '\n';
        return 1;
    }
    return 0;
}
