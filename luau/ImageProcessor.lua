
-- T-Akus Printer | Luau Image Processor
-- Converts image-service RGBA data into 32x32 pixels.

local HttpService = game:GetService("HttpService")

local ImageProcessor = {}
ImageProcessor.Resolution = 32

function ImageProcessor.Fetch(serviceBaseUrl, imageUrl)
    assert(type(serviceBaseUrl) == "string" and serviceBaseUrl ~= "", "Missing service URL")
    assert(type(imageUrl) == "string" and imageUrl ~= "", "Missing image URL")

    local endpoint = serviceBaseUrl:gsub("/+$", "") .. "/pixels?url=" ..
        HttpService:UrlEncode(imageUrl)

    local response = HttpService:GetAsync(endpoint)
    local decoded = HttpService:JSONDecode(response)

    assert(decoded.ok == true, decoded.error or "Image service failed")
    assert(decoded.width == 32 and decoded.height == 32, "Unexpected image dimensions")
    assert(type(decoded.pixels) == "table" and #decoded.pixels == 1024, "Invalid pixel array")

    local pixels = table.create(1024)

    for index, rgba in ipairs(decoded.pixels) do
        assert(type(rgba) == "table" and #rgba == 4, "Invalid RGBA pixel")

        pixels[index] = {
            r = math.clamp(tonumber(rgba[1]) or 0, 0, 255),
            g = math.clamp(tonumber(rgba[2]) or 0, 0, 255),
            b = math.clamp(tonumber(rgba[3]) or 0, 0, 255),
            a = math.clamp(tonumber(rgba[4]) or 0, 0, 255),
            x = ((index - 1) % 32) + 1,
            y = math.floor((index - 1) / 32) + 1
        }
    end

    return pixels
end

function ImageProcessor.IsTransparent(pixel, threshold)
    threshold = threshold or 12
    return pixel.a < threshold
end

function ImageProcessor.NearestColor(pixel, palette)
    assert(type(palette) == "table" and #palette > 0, "Palette is empty")

    local best = nil
    local bestDistance = math.huge

    for _, color in ipairs(palette) do
        local dr = pixel.r - color.r
        local dg = pixel.g - color.g
        local db = pixel.b - color.b

        local distance =
            0.30 * dr * dr +
            0.59 * dg * dg +
            0.11 * db * db

        if distance < bestDistance then
            bestDistance = distance
            best = color
        end
    end

    return best, bestDistance
end

return ImageProcessor
