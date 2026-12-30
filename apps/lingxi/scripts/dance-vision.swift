// macOS 14+. Video frames stay local. Decode pictures only, never audio.
import Foundation
import AVFoundation
import Vision
import simd

struct Sample: Encodable {
    let t: Double
    let joints: [String: [Float]]
}

guard #available(macOS 14.0, *), CommandLine.arguments.count == 3,
      let rate = Double(CommandLine.arguments[2]), (1...60).contains(rate) else {
    FileHandle.standardError.write(Data("dance-vision.swift video-path frames-per-second (macOS 14+)\n".utf8))
    exit(2)
}
let asset = AVURLAsset(url: URL(fileURLWithPath: CommandLine.arguments[1]))
let duration = try await asset.load(.duration).seconds
guard duration.isFinite, duration > 0 else { exit(2) }
let generator = AVAssetImageGenerator(asset: asset)
generator.appliesPreferredTrackTransform = true
generator.maximumSize = CGSize(width: 960, height: 960)
generator.requestedTimeToleranceAfter = CMTime(seconds: 0.5/rate, preferredTimescale: 600)
generator.requestedTimeToleranceBefore = generator.requestedTimeToleranceAfter
let names: [String: VNHumanBodyPose3DObservation.JointName] = [
    "shoulderL":.leftShoulder, "shoulderR":.rightShoulder,
    "elbowL":.leftElbow, "elbowR":.rightElbow, "wristL":.leftWrist, "wristR":.rightWrist,
    "hipL":.leftHip, "hipR":.rightHip, "kneeL":.leftKnee, "kneeR":.rightKnee,
    "ankleL":.leftAnkle, "ankleR":.rightAnkle, "head":.centerHead
]
var frames = [Sample]()
let count = Int(ceil(duration*rate))
for index in 0..<count {
    let t = Double(index)/rate
    let timestamp = CMTime(seconds:t,preferredTimescale:600)
    guard let image = try? await generator.image(at: timestamp).image else {continue}
    try autoreleasepool {
        let request = VNDetectHumanBodyPose3DRequest()
        try VNImageRequestHandler(cgImage:image,options:[:]).perform([request])
        guard let pose = request.results?.first else {return}
        var points = [String: [Float]]()
        for (key,name) in names {
            // Raw joint positions are pelvis-relative and lose every turn.
            guard let local = try? pose.recognizedPoint(name).position.columns.3 else {return}
            let p = pose.cameraOriginMatrix * local
            points[key] = [p.x,p.y,p.z]
        }
        frames.append(Sample(t:t,joints:points))
    }
}
FileHandle.standardError.write(Data("Vision: \(frames.count)/\(count) usable poses\n".utf8))
guard frames.count >= 3, frames.count*5 >= count*3 else {exit(3)}
FileHandle.standardOutput.write(try JSONEncoder().encode(frames))
