import SwiftUI

/// The lyre from the app icon (public/brands/solar-lyre-mark.svg), fitted to a square.
struct ApolloMark: Shape {
    func path(in rect: CGRect) -> Path {
        let side = min(rect.width, rect.height)
        func at(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
            CGPoint(x: rect.midX + (x - 0.5) * side, y: rect.midY + (y - 0.5) * side)
        }
        var path = Path()
        path.move(to: at(0.3269, 0.7439))
        path.addLine(to: at(0.3269, 0.3689))
        path.addCurve(to: at(0.3413, 0.3545), control1: at(0.3269, 0.3593), control2: at(0.3317, 0.3545))
        path.addLine(to: at(0.3846, 0.3545))
        path.addCurve(to: at(0.3990, 0.3689), control1: at(0.3942, 0.3545), control2: at(0.3990, 0.3593))
        path.addLine(to: at(0.3990, 0.7680))
        path.addLine(to: at(0.3269, 0.7439))
        path.closeSubpath()
        path.move(to: at(0.4615, 0.7776))
        path.addLine(to: at(0.4615, 0.2055))
        path.addCurve(to: at(0.4760, 0.1910), control1: at(0.4615, 0.1959), control2: at(0.4663, 0.1910))
        path.addLine(to: at(0.5192, 0.1910))
        path.addCurve(to: at(0.5337, 0.2055), control1: at(0.5288, 0.1910), control2: at(0.5337, 0.1959))
        path.addLine(to: at(0.5337, 0.7776))
        path.addLine(to: at(0.4615, 0.7776))
        path.closeSubpath()
        path.move(to: at(0.5962, 0.7680))
        path.addLine(to: at(0.5962, 0.3016))
        path.addCurve(to: at(0.6106, 0.2872), control1: at(0.5962, 0.2920), control2: at(0.6010, 0.2872))
        path.addLine(to: at(0.6538, 0.2872))
        path.addCurve(to: at(0.6683, 0.3016), control1: at(0.6635, 0.2872), control2: at(0.6683, 0.2920))
        path.addLine(to: at(0.6683, 0.7487))
        path.addLine(to: at(0.5962, 0.7680))
        path.closeSubpath()
        path.move(to: at(0.0000, 0.0949))
        path.addCurve(to: at(0.2596, 0.3785), control1: at(0.1346, 0.1430), control2: at(0.2500, 0.2295))
        path.addCurve(to: at(0.2788, 0.6526), control1: at(0.2692, 0.4747), control2: at(0.2260, 0.5709))
        path.addCurve(to: at(0.5144, 0.7247), control1: at(0.3221, 0.7247), control2: at(0.4183, 0.7391))
        path.addCurve(to: at(0.7404, 0.5468), control1: at(0.6346, 0.7103), control2: at(0.7212, 0.6526))
        path.addCurve(to: at(0.7308, 0.2824), control1: at(0.7548, 0.4603), control2: at(0.7115, 0.3785))
        path.addCurve(to: at(1.0000, 0.0276), control1: at(0.7548, 0.1574), control2: at(0.8654, 0.0949))
        path.addCurve(to: at(0.8702, 0.3160), control1: at(0.9231, 0.1237), control2: at(0.8702, 0.2007))
        path.addCurve(to: at(0.8942, 0.6478), control1: at(0.8654, 0.4218), control2: at(0.9135, 0.5276))
        path.addCurve(to: at(0.5481, 0.9651), control1: at(0.8702, 0.8161), control2: at(0.7308, 0.9362))
        path.addCurve(to: at(0.1394, 0.8064), control1: at(0.3750, 0.9939), control2: at(0.2067, 0.9314))
        path.addCurve(to: at(0.1202, 0.4747), control1: at(0.0817, 0.7007), control2: at(0.1058, 0.5853))
        path.addCurve(to: at(0.0000, 0.0949), control1: at(0.1442, 0.3209), control2: at(0.1058, 0.2103))
        path.closeSubpath()
        return path
    }
}

/// A solid disc with the mark cut out of it, so the wallpaper shows through.
struct ApolloBadge: View {
    var body: some View {
        GeometryReader { space in
            let side = min(space.size.width, space.size.height)
            ZStack {
                Circle()
                ApolloMark().frame(width: side * 0.6, height: side * 0.6).blendMode(.destinationOut)
            }
            .compositingGroup()
            .frame(width: space.size.width, height: space.size.height)
        }
    }
}
