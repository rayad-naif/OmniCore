import { motion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Mail, MapPin, Phone } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { track } from "@/lib/analytics";

export default function Contact() {
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setIsSubmitting(true);

    const form = e.currentTarget;
    const value = (name: string) =>
      (form.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement).value.trim();
    const name = `${value("firstName")} ${value("lastName")}`;
    const email = value("email");
    const company = value("company");
    const message = value("message");

    try {
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, company, message }),
      });
      const data = (await res.json().catch(() => ({}))) as { delivered?: boolean };
      if (!res.ok || !data.delivered) throw new Error("not delivered");
      track("generate_lead");
      toast.success("Message sent", { description: "Thank you. We'll reply by email." });
      form.reset();
    } catch {
      // Our server could not email the message, so hand it to the visitor's own
      // email app and keep what they typed on the page.
      const subject = encodeURIComponent(`OmniCore Enquiry from ${name}${company ? ` (${company})` : ""}`);
      const body = encodeURIComponent(
        `Name: ${name}\nEmail: ${email}${company ? `\nCompany: ${company}` : ""}\n\n${message}`
      );
      window.location.href = `mailto:malikrayad110@gmail.com?subject=${subject}&body=${body}`;
      toast("Please send it from your email app", {
        description: "We've filled the message in for you. You can also write to malikrayad110@gmail.com.",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="flex flex-col w-full min-h-screen bg-background pt-16">
      <section className="py-20 md:py-32 relative overflow-hidden">
        <div className="absolute top-0 right-0 w-[50%] h-[50%] bg-[#B8892F]/5 blur-[100px] rounded-full pointer-events-none" />
        
        <div className="container mx-auto px-4 md:px-8 relative z-10">
          <div className="text-center max-w-2xl mx-auto mb-16">
            <motion.h1 
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              className="text-4xl md:text-6xl font-bold tracking-tight mb-6 font-serif"
            >
              Get in touch
            </motion.h1>
            <motion.p 
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.1 }}
              className="text-lg text-muted-foreground text-balance"
            >
              Whether you're looking for a demo, need help with billing, or just have a question about our API, our team is ready to help.
            </motion.p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-5 gap-12 max-w-6xl mx-auto">
            {/* Contact Info */}
            <motion.div 
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0.2 }}
              className="lg:col-span-2 flex flex-col gap-8"
            >
              <div className="bg-card border border-border/50 p-8 rounded-3xl shadow-sm">
                <h3 className="font-semibold text-xl mb-6">Contact Information</h3>
                
                <div className="flex flex-col gap-6">
                  <div className="flex items-start gap-4">
                    <div className="w-10 h-10 rounded-full bg-[#B8892F]/10 flex items-center justify-center text-[#B8892F] flex-shrink-0">
                      <Mail className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="font-medium text-sm mb-1">General Enquiries</h4>
                      <a href="mailto:malikrayad110@gmail.com" className="text-muted-foreground hover:text-[#B8892F] transition-colors block">malikrayad110@gmail.com</a>
                    </div>
                  </div>
                  
                  <div className="flex items-start gap-4">
                    <div className="w-10 h-10 rounded-full bg-[#B8892F]/10 flex items-center justify-center text-[#B8892F] flex-shrink-0">
                      <MapPin className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="font-medium text-sm mb-1">Office</h4>
                      <p className="text-muted-foreground">IR Atelier (Idylle Radieuse)<br />Multan, Punjab, Pakistan</p>
                    </div>
                  </div>

                  <div className="flex items-start gap-4">
                    <div className="w-10 h-10 rounded-full bg-[#B8892F]/10 flex items-center justify-center text-[#B8892F] flex-shrink-0">
                      <Phone className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="font-medium text-sm mb-1">Phone &amp; WhatsApp</h4>
                      <a href="tel:+923294816780" className="text-muted-foreground hover:text-[#B8892F] transition-colors block">+92 329 4816780</a>
                    </div>
                  </div>
                </div>
              </div>

              <div className="bg-[#B8892F] text-white p-8 rounded-3xl shadow-lg relative overflow-hidden">
                <div className="absolute top-0 right-0 w-32 h-32 bg-white/20 rounded-full blur-[40px]" />
                <h3 className="font-bold text-xl mb-3 relative z-10 font-serif">Already a customer?</h3>
                <p className="text-white/90 mb-6 relative z-10 text-sm">
                  Write to us from the email address on your account and we'll look into it.
                </p>
                <a href="/dashboard/" className="text-sm font-semibold underline underline-offset-4 hover:text-white relative z-10">
                  Log in to your workspace
                </a>
              </div>
            </motion.div>

            {/* Contact Form */}
            <motion.div 
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0.3 }}
              className="lg:col-span-3 bg-card border border-border/50 p-8 md:p-10 rounded-3xl shadow-sm"
            >
              <form onSubmit={handleSubmit} className="flex flex-col gap-6">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-2">
                    <Label htmlFor="firstName">First name</Label>
                    <Input id="firstName" placeholder="Jane" required className="bg-background" />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="lastName">Last name</Label>
                    <Input id="lastName" placeholder="Smith" required className="bg-background" />
                  </div>
                </div>
                
                <div className="space-y-2">
                  <Label htmlFor="email">Work email</Label>
                  <Input id="email" type="email" placeholder="jane@company.com" required className="bg-background" />
                </div>
                
                <div className="space-y-2">
                  <Label htmlFor="company">Company name</Label>
                  <Input id="company" placeholder="Acme Inc." className="bg-background" />
                </div>
                
                <div className="space-y-2">
                  <Label htmlFor="message">How can we help?</Label>
                  <Textarea 
                    id="message" 
                    placeholder="Tell us about your support setup and what you're looking for..." 
                    className="min-h-[150px] bg-background resize-none focus-visible:ring-[#B8892F]" 
                    required 
                  />
                </div>
                
                <Button 
                  type="submit" 
                  size="lg" 
                  className="w-full sm:w-auto self-start mt-2 rounded-full px-8 bg-[#B8892F] hover:bg-[#9A7426] text-white"
                  disabled={isSubmitting}
                >
                  {isSubmitting ? "Sending..." : "Send Message"}
                </Button>
              </form>
            </motion.div>
          </div>
        </div>
      </section>

      {/* Book a setup call */}
      <section className="pb-20 md:pb-32">
        <div className="container mx-auto px-4 md:px-8">
          <div className="max-w-3xl mx-auto text-center mb-10">
            <h2 className="text-3xl md:text-4xl font-bold font-serif mb-4">Book a setup call</h2>
            <p className="text-muted-foreground text-balance">
              Prefer to talk it through first? Message us on WhatsApp to pick a time, and we'll help you get your
              account configured and your brands connected.
            </p>
          </div>
          <div className="flex justify-center">
            <a
              href="https://wa.me/923294816780?text=Hi%2C%20I%27d%20like%20to%20book%20an%20OmniCore%20setup%20call."
              target="_blank"
              rel="noopener noreferrer"
            >
              <Button className="rounded-full px-8 bg-[#B8892F] hover:bg-[#9A7426] text-white font-semibold">
                Book on WhatsApp
              </Button>
            </a>
          </div>
        </div>
      </section>
    </div>
  );
}
